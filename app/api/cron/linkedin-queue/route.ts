import { NextResponse } from 'next/server';
import { runCron } from '@/lib/cron-runs';
import { processLinkedInQueue } from '@/lib/linkedin-queue';

export const maxDuration = 120;
export const dynamic = 'force-dynamic';

/** Var 5:e minut: skickar högst ett köat LinkedIn-utskick per kund (inom tidsfönster, dygnstak och slumpad paus). */
export async function GET(req: Request) {
  if (!process.env.CRON_SECRET || req.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  const res = await runCron('linkedin-queue', () => processLinkedInQueue(Date.now() + 90_000));
  return NextResponse.json(res);
}
