'use server';

import { revalidatePath } from 'next/cache';
import { getTenantContext } from '@/lib/auth';
import { upsertCompany } from '@/lib/ingest';
import { companyNameFromDomain } from '@/lib/matching';
import { normalizeDomain } from '@/lib/normalize';
import { createAdminClient } from '@/lib/supabase/admin';

type Result = { ok?: true; count?: number; error?: string };
export type CompanyNote = { id: string; body: string; created_by: string | null; created_at: string; updated_at: string | null };
const UUID = /^[0-9a-f-]{36}$/i;
const NOTE_COLS = 'id, body, created_by, created_at, updated_at';

/** Sätter eller tar bort hyperfokus. Ett fokusbolag följs alltid, så "Not followed" hävs. */
export async function setHyperfocus(slug: string, ids: string[], on: boolean): Promise<Result> {
  const ctx = await getTenantContext(slug);
  const list = [...new Set((Array.isArray(ids) ? ids : []).filter((x) => typeof x === 'string' && UUID.test(x)))].slice(0, 1000);
  const db = createAdminClient();
  let count = 0;
  for (let i = 0; i < list.length; i += 200) {
    const { data, error } = await db.from('companies')
      .update(on ? { hyperfocus_at: new Date().toISOString(), hyperfocus_by: ctx.email, unfollowed_at: null, unfollowed_by: null } : { hyperfocus_at: null, hyperfocus_by: null })
      .eq('tenant_id', ctx.tenant.id).in('id', list.slice(i, i + 200)).select('id');
    if (error) return { error: error.message, count };
    count += data?.length ?? 0;
  }
  revalidatePath(`/t/${slug}`, 'layout');
  return { ok: true, count };
}

/** Lägger till bolag i hyperfokus från namn eller webbadresser, ett per rad. Bolag som saknas skapas. */
export async function addHyperfocusCompanies(slug: string, text: string): Promise<Result> {
  const ctx = await getTenantContext(slug);
  const lines = [...new Set(String(text ?? '').split(/[\n,;]+/).map((l) => l.trim().slice(0, 200)).filter(Boolean))];
  if (!lines.length) return { error: 'Write at least one company name or website.' };
  if (lines.length > 50) return { error: 'Add at most 50 companies at a time.' };
  const db = createAdminClient();
  const ids: string[] = [], failed: string[] = [];
  for (const line of lines) {
    const domain = !/\s/.test(line) && /\.[a-z]{2,}(\/|$)/i.test(line) ? normalizeDomain(line) : null;
    try { ids.push(await upsertCompany(db, ctx.tenant.id, { name: domain ? companyNameFromDomain(domain) : line, domain: domain ?? undefined } as any)); }
    catch { failed.push(line); }
  }
  const r = ids.length ? await setHyperfocus(slug, ids, true) : { count: 0 } as Result;
  if (r.error) return r;
  return failed.length ? { error: `Could not add: ${failed.join(', ')}.`, count: r.count } : { ok: true, count: r.count };
}

export async function listCompanyNotes(slug: string, companyId: string): Promise<{ notes: CompanyNote[]; error?: string }> {
  const ctx = await getTenantContext(slug);
  if (!UUID.test(companyId)) return { notes: [], error: 'Company not found.' };
  const { data, error } = await createAdminClient().from('company_notes').select(NOTE_COLS).eq('tenant_id', ctx.tenant.id).eq('company_id', companyId).order('created_at', { ascending: false }).limit(200);
  return error ? { notes: [], error: error.message } : { notes: (data ?? []) as CompanyNote[] };
}

/** Ny anteckning (utan id) eller ändring av en befintlig. */
export async function saveCompanyNote(slug: string, companyId: string, body: string, id?: string): Promise<{ note?: CompanyNote; error?: string }> {
  const ctx = await getTenantContext(slug);
  const text = String(body ?? '').trim();
  if (!text) return { error: 'Write a note first.' };
  if (text.length > 5000) return { error: 'The note is too long (max 5,000 characters).' };
  if (!UUID.test(companyId) || (id && !UUID.test(id))) return { error: 'Not found.' };
  const db = createAdminClient();
  const t = ctx.tenant.id;
  if (id) {
    const { data, error } = await db.from('company_notes').update({ body: text, updated_at: new Date().toISOString() }).eq('tenant_id', t).eq('company_id', companyId).eq('id', id).select(NOTE_COLS).maybeSingle();
    if (error || !data) return { error: error?.message ?? 'The note no longer exists.' };
    revalidatePath(`/t/${slug}/companies`, 'layout');
    return { note: data as CompanyNote };
  }
  // Bolaget måste tillhöra kunden.
  const { data: c } = await db.from('companies').select('id').eq('tenant_id', t).eq('id', companyId).maybeSingle();
  if (!c) return { error: 'Company not found.' };
  const { data, error } = await db.from('company_notes').insert({ tenant_id: t, company_id: companyId, body: text, created_by: ctx.email }).select(NOTE_COLS).single();
  if (error) return { error: error.message };
  revalidatePath(`/t/${slug}/companies`, 'layout');
  return { note: data as CompanyNote };
}

export async function deleteCompanyNote(slug: string, companyId: string, id: string): Promise<{ error?: string }> {
  const ctx = await getTenantContext(slug);
  if (!UUID.test(id) || !UUID.test(companyId)) return { error: 'Not found.' };
  const { error } = await createAdminClient().from('company_notes').delete().eq('tenant_id', ctx.tenant.id).eq('company_id', companyId).eq('id', id);
  if (error) return { error: error.message };
  revalidatePath(`/t/${slug}/companies`, 'layout');
  return {};
}
