import { NextResponse } from 'next/server';
import { z } from 'zod';
import { saveCompany, tenantFromApiKey } from '@/lib/ingest';
import { CompanySchema, ContactSchema } from '@/lib/normalize';
import { createAdminClient } from '@/lib/supabase/admin';

const Item = z.object({ company: CompanySchema, contacts: z.array(ContactSchema).max(100).optional() });

/** POST /api/companies – sparar företag och kontakter (utan signal). Header x-api-key: kundens API-nyckel. */
export async function POST(req: Request) {
  const tenantId = await tenantFromApiKey(req);
  if (!tenantId) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const body = await req.json().catch(() => null);
  const parsed = z.array(Item).max(200).safeParse(Array.isArray(body) ? body : [body]);
  if (!parsed.success) return NextResponse.json({ error: 'invalid_payload', issues: parsed.error.issues }, { status: 400 });
  const db = createAdminClient();
  const results = [];
  for (const item of parsed.data) {
    try { results.push({ status: 'saved', ...(await saveCompany(db, tenantId, item.company, item.contacts ?? [])) }); }
    catch (e: any) { results.push({ status: 'error', error: e?.message ?? String(e) }); }
  }
  const failed = results.filter((r) => r.status === 'error').length;
  return NextResponse.json({ results }, { status: failed === results.length ? 500 : 200 });
}
