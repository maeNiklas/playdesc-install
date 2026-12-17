import { ActivityIn, upsertActivityExt } from '@/lib/external-api';
import { handleBatch } from '@/lib/api-route';

export const maxDuration = 300;

/** POST /api/v1/activities – se docs/playdesc-api.md. */
export async function POST(req: Request) {
  return handleBatch(req, 'activities', ActivityIn, 500, (db, t, s, item) => upsertActivityExt(db, t, s, item as any), { fit: false });
}
