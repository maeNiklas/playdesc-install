import { CompanyIn, upsertCompanyExt } from '@/lib/external-api';
import { handleBatch } from '@/lib/api-route';

export const maxDuration = 300;

/** POST /api/v1/companies – se docs/playdesc-api.md. */
export async function POST(req: Request) {
  return handleBatch(req, 'companies', CompanyIn, 500, (db, t, s, item) => upsertCompanyExt(db, t, s, item as any), { fit: false });
}
