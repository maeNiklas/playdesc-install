import { NextResponse } from 'next/server';
import { extractLookup, finishLookup, type LookupKind } from '@/lib/clay';
import { createAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

/** Clay (HTTP API-kolumn i kundens tabell) skickar tillbaka e-post eller LinkedIn-URL hit. Token är unik per förfrågan. */
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[a-f0-9]{48}$/.test(token)) return NextResponse.json({ error: 'not found' }, { status: 404 });
  const db = createAdminClient();
  const { data: lookup } = await db.from('email_lookups').select('tenant_id, contact_id, kind').eq('token', token).maybeSingle();
  if (!lookup) return NextResponse.json({ error: 'not found' }, { status: 404 });

  const raw = await req.text();
  let payload: unknown = raw;
  try { payload = JSON.parse(raw); } catch { /* ren text är också ok */ }
  const kind = (lookup.kind === 'linkedin' || lookup.kind === 'phone' ? lookup.kind : 'email') as LookupKind;
  const value = extractLookup(kind, payload);
  const response = typeof payload === 'object' ? payload : { text: raw.slice(0, 2000) };
  await finishLookup(lookup.tenant_id, lookup.contact_id, token, kind, { value, response });
  return NextResponse.json({ ok: true, found: Boolean(value) });
}
