'use server';

import { revalidatePath } from 'next/cache';
import { getTenantContext } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { crmOutcomeText, deleteEverywhere } from '@/lib/crm/deletion';

type Result = { ok?: true; count?: number; error?: string; crm?: string };

function clean(ids: unknown): string[] {
  return Array.isArray(ids) ? [...new Set(ids.filter((x): x is string => typeof x === 'string' && x.length < 64))].slice(0, 1000) : [];
}

function refresh(slug: string) {
  revalidatePath(`/t/${slug}`, 'layout');
}

/** Lägg till eller ta bort markerade bolag i Signal Sourcing. Att lägga till börjar också följa dem igen. */
export async function bulkSetSourcing(slug: string, ids: string[], on: boolean): Promise<Result> {
  const ctx = await getTenantContext(slug);
  const list = clean(ids);
  if (!list.length) return { ok: true, count: 0 };
  const db = createAdminClient();
  let count = 0;
  for (let i = 0; i < list.length; i += 200) {
    const { data, error } = await db.from('companies')
      .update(on ? { in_sourcing: true, unfollowed_at: null, unfollowed_by: null } : { in_sourcing: false })
      .eq('tenant_id', ctx.tenant.id).in('id', list.slice(i, i + 200)).select('id');
    if (error) return { error: error.message, count };
    count += data?.length ?? 0;
  }
  refresh(slug);
  return { ok: true, count };
}

/** Sluta följa markerade bolag – samma som "✕ Stop following" i Opportunity Desk, för flera på en gång. */
export async function bulkUnfollow(slug: string, ids: string[]): Promise<Result> {
  const ctx = await getTenantContext(slug);
  const list = clean(ids);
  if (!list.length) return { ok: true, count: 0 };
  const db = createAdminClient();
  const now = new Date().toISOString();
  let count = 0;
  for (let i = 0; i < list.length; i += 200) {
    const chunk = list.slice(i, i + 200);
    const { data, error } = await db.from('companies').update({ in_sourcing: false, hyperfocus_at: null, hyperfocus_by: null, unfollowed_at: now, unfollowed_by: ctx.email })
      .eq('tenant_id', ctx.tenant.id).in('id', chunk).select('id');
    if (error) return { error: error.message, count };
    count += data?.length ?? 0;
    const { data: evs } = await db.from('events').update({ status: 'dismissed', handled_at: now, snoozed_until: null })
      .eq('tenant_id', ctx.tenant.id).in('company_id', chunk).in('status', ['new', 'seen', 'snoozed']).select('id');
    const evIds = (evs ?? []).map((r) => r.id as string);
    if (evIds.length) await db.from('event_actions').insert(evIds.map((id) => ({ tenant_id: ctx.tenant.id, event_id: id, user_email: ctx.email, action: 'dismissed' })));
  }
  refresh(slug);
  return { ok: true, count };
}

/** Radera markerade bolag med deras personer, signaler och aktiviteter – och i CRM:et om det är valt. Bara för admins. */
export async function bulkDeleteCompanies(slug: string, ids: string[]): Promise<Result> {
  const ctx = await getTenantContext(slug);
  if (!ctx.canManage) return { error: 'Only admins can delete companies.' };
  try {
    const o = await deleteEverywhere(ctx.tenant.id, 'companies', clean(ids), ctx.email);
    refresh(slug);
    return { ok: true, count: o.deleted, crm: crmOutcomeText(o) };
  } catch (e: any) {
    refresh(slug);
    return { error: String(e?.message ?? e).slice(0, 300) };
  }
}

/** Radera markerade kontakter – och i CRM:et om det är valt. Bolagen och signalerna på dem finns kvar. Bara för admins. */
export async function bulkDeleteContacts(slug: string, ids: string[]): Promise<Result> {
  const ctx = await getTenantContext(slug);
  if (!ctx.canManage) return { error: 'Only admins can delete contacts.' };
  try {
    const o = await deleteEverywhere(ctx.tenant.id, 'contacts', clean(ids), ctx.email);
    refresh(slug);
    return { ok: true, count: o.deleted, crm: crmOutcomeText(o) };
  } catch (e: any) {
    refresh(slug);
    return { error: String(e?.message ?? e).slice(0, 300) };
  }
}

/** Bolagen som markerade kontakter hör till – för att kunna bedöma deras fit. */
export async function companiesOfContacts(slug: string, ids: string[]): Promise<string[]> {
  const ctx = await getTenantContext(slug);
  const list = clean(ids);
  if (!list.length) return [];
  const { data } = await createAdminClient().from('contacts').select('company_id').eq('tenant_id', ctx.tenant.id).in('id', list).not('company_id', 'is', null);
  return [...new Set((data ?? []).map((r) => r.company_id as string))];
}
