import { NextResponse } from 'next/server';
import { runCron } from '@/lib/cron-runs';
import { dispatchSourcing } from '@/lib/signal-sourcing';

export const maxDuration = 300;
export const dynamic = 'force-dynamic';

/** Varje timme: söker signaler på webben för kunder som slagit på Signal Sourcing. Anropas av Vercel Cron med Authorization: Bearer CRON_SECRET. */
export async function GET(req: Request) {
  if (!process.env.CRON_SECRET || req.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  const res = await runCron('signal-sourcing', () => dispatchSourcing(Date.now() + 250_000));
  return NextResponse.json(res);
}
