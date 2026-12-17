import { NextResponse } from 'next/server';
import { catchUpFit } from '@/lib/auto-fit';
import { processDueEmails } from '@/lib/scheduled';
import { processLinkedInOutreach } from '@/lib/linkedin-outreach';
import { processLinkedInQueue } from '@/lib/linkedin-queue';
import { runCron } from '@/lib/cron-runs';
import { pruneSignalLog } from '@/lib/signal-log';

export const maxDuration = 300;
export const dynamic = 'force-dynamic';

/**
 * Var 15:e minut dygnet runt: köade mejl (skickas bara under arbetstid), LinkedIn-meddelanden (dygnet runt) och ICP-bedömningar som saknas.
 * Anropas av Vercel Cron med Authorization: Bearer CRON_SECRET. Varje körning loggas och larmar vid fel.
 */
export async function GET(req: Request) {
  if (!process.env.CRON_SECRET || req.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  const res = await runCron('send-scheduled', async () => {
    const started = Date.now();
    const emails = await processDueEmails().catch((e) => ({ error: String(e?.message ?? e) }));
    const linkedin = await processLinkedInOutreach(started + 150_000).catch((e) => ({ error: String(e?.message ?? e) }));
    // Kön körs också här, så att den fungerar även där bara det här jobbet är schemalagt (t.ex. GitHub Actions var 15:e minut).
    const linkedinQueue = await processLinkedInQueue(started + 180_000).catch((e) => ({ error: String(e?.message ?? e) }));
    // Uppsamling av ICP-bedömningar som saknas – en gång i timmen räcker (nya signaler bedöms redan direkt).
    const fit = new Date().getUTCMinutes() < 15
      ? await catchUpFit(started + 270_000).catch((e) => ({ error: String(e?.message ?? e) }))
      : { skipped: 'hourly' };
    if (new Date().getUTCMinutes() < 15) await pruneSignalLog().catch(() => {});
    return { emails, linkedin, linkedinQueue, fit };
  });
  return NextResponse.json(res);
}
