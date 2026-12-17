import { ContactIn, upsertContactExt } from '@/lib/external-api';
import { handleBatch } from '@/lib/api-route';

export const maxDuration = 300;

/** POST /api/v1/contacts – se docs/playdesc-api.md. */
export async function POST(req: Request) {
  return handleBatch(req, 'contacts', ContactIn, 1000, (db, t, s, item) => upsertContactExt(db, t, s, item as any), { fit: false });
}
