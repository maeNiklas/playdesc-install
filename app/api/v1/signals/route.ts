import { SignalIn, upsertSignalExt } from '@/lib/external-api';
import { handleBatch } from '@/lib/api-route';

export const maxDuration = 300;

/** POST /api/v1/signals – se docs/playdesc-api.md. */
export async function POST(req: Request) {
  return handleBatch(req, 'signals', SignalIn, 200, (db, t, s, item) => upsertSignalExt(db, t, s, item as any), { fit: true, log: true, channel: 'api' });
}
