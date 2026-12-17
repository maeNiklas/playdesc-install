'use server';

import { checkClayLookup, requestFromClay } from '@/lib/clay';
import { createNamedList, hideOnCallList, moveToList, resolveCallList, tenantFromCallList } from '@/lib/call-list';
import { createAdminClient } from '@/lib/supabase/admin';
import { siteOrigin } from '@/lib/env';
import { headers } from 'next/headers';

async function tenantOrThrow(token: string) {
  const t = await tenantFromCallList(token);
  if (!t) throw new Error('This call list link is no longer active.');
  return t;
}

/** Tar bort ett bolag från ringlistan. */
export async function removeCompany(token: string, companyId: string) {
  const t = await tenantOrThrow(token);
  return hideOnCallList(t.id, 'company', companyId);
}

/** Tar bort en person från ringlistan – nästa bästa person på bolaget visas i stället. */
export async function removePerson(token: string, contactId: string) {
  const t = await tenantOrThrow(token);
  return hideOnCallList(t.id, 'contact', contactId);
}

/** Ber Clay hitta personens mobilnummer. */
export async function findPhone(token: string, contactId: string) {
  const t = await tenantOrThrow(token);
  const { data } = await createAdminClient().from('contacts').select('id').eq('id', contactId).eq('tenant_id', t.id).maybeSingle();
  if (!data) return { error: 'Person not found.' };
  const h = await headers();
  const origin = siteOrigin(`https://${h.get('x-forwarded-host') ?? h.get('host')}`);
  const r = await requestFromClay(t.id, contactId, 'phone', origin, 'call list');
  if ('error' in r) return { error: r.error as string };
  return { status: r.status ?? 'pending', value: r.value ?? null };
}

/** Kollar en pågående telefonsökning. */
export async function checkPhone(token: string, contactId: string) {
  const t = await tenantOrThrow(token);
  const r = await checkClayLookup(t.id, contactId, 'phone');
  return { status: r.status, value: r.value ?? null };
}

/** Skickar valda bolag till en namngiven lista (befintlig eller ny) – de försvinner då ur huvudlistan. */
export async function sendToList(token: string, companyIds: string[], target: { listId?: string; newName?: string }) {
  const ref = await resolveCallList(token);
  if (!ref) return { error: 'This call list link is no longer active.' };
  let listId = target.listId ?? null;
  let name = '';
  if (!listId) {
    const c = await createNamedList(ref.tenant.id, target.newName ?? '', null);
    if ('error' in c) return { error: c.error as string };
    listId = c.id; name = c.name;
  }
  const r = await moveToList(ref.tenant.id, listId, companyIds);
  if ('error' in r) return { error: r.error as string };
  return { ok: true, moved: r.moved, listName: name };
}
