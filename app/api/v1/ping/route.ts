import { NextResponse } from 'next/server';
import { authApiKey } from '@/lib/api-keys';

/** GET /api/v1/ping – testar API-nyckeln. */
export async function GET(req: Request) {
  const auth = await authApiKey(req);
  if (!auth) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  return NextResponse.json({ ok: true, account: auth.account, key: auth.name, source: auth.source });
}
