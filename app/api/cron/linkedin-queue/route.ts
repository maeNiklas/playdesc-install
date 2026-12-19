import { NextResponse } from 'next/server';
import { runCron } from '@/lib/cron-runs';
import { processLinkedInQueue } from '@/lib/linkedin-queue';
import { syncAllNewConnections } from '@/lib/linkedin-connections';
import { syncAllReplies } from '@/lib/replies';

export const maxDuration = 120;
export const dynamic = 'force-dynamic';

/** Var 5:e minut: skickar högst ett köat LinkedIn-utskick per kund (inom tidsfönster, dygnstak och slumpad paus). */
export async function GET(req: Request) {
  if (!process.env.CRON_SECRET || req.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  const res = await runCron('linkedin-queue', async () => {
    const queue = await processLinkedInQueue(Date.now() + 55_000);
    // Nya kontakter / accepterade förfrågningar (högst var 15:e minut per kund).
    const connections = await syncAllNewConnections(Date.now() + 30_000).catch((e) => ({ error: String(e?.message ?? e) }));
    // Svar på mejl och LinkedIn (för statistiken på startsidan).
    const replies = await syncAllReplies(Date.now() + 25_000).catch((e) => ({ error: String(e?.message ?? e) }));
    return { ...(queue as any), connections, replies };
  });
  return NextResponse.json(res);
}
