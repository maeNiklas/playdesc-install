import { NextResponse } from 'next/server';
import { runCron } from '@/lib/cron-runs';
import { dispatchSlack } from '@/lib/slack';

export const maxDuration = 150;
export const dynamic = 'force-dynamic';

/** Var 5:e minut: postar nya signaler i kundernas Slack-kanaler. Anropas av Vercel Cron med Authorization: Bearer CRON_SECRET. */
export async function GET(req: Request) {
  if (!process.env.CRON_SECRET || req.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  const res = await runCron('slack', () => dispatchSlack(Date.now() + 120_000));
  return NextResponse.json(res);
}
