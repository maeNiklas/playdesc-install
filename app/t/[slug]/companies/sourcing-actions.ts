'use server';

import { revalidatePath } from 'next/cache';
import { getTenantContext } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { crmOutcomeText, deleteEverywhere } from '@/lib/crm/deletion';

function refresh(slug: string, companyId?: string) {
  if (companyId) revalidatePath(`/t/${slug}/companies/${companyId}`);
  revalidatePath(`/t/${slug}/companies`);
  revalidatePath(`/t/${slug}/signal-sourcing`);
  revalidatePath(`/t/${slug}`);
}

/** Lägger till eller tar bort ett bolag ur Signal Sourcing-audiencen. Att lägga till börjar också följa bolaget igen. */
export async function setInSourcing(slug: string, companyId: string, on: boolean) {
  const ctx = await getTenantContext(slug);
  await createAdminClient().from('companies').update(on ? { in_sourcing: true, unfollowed_at: null, unfollowed_by: null } : { in_sourcing: false })
    .eq('tenant_id', ctx.tenant.id).eq('id', companyId);
  refresh(slug, companyId);
}

/**
 * Sluta följa ett bolag: det tas ur Signal Sourcing (oavsett urval), dess aktiva signaler
 * lämnar Opportunity Desk, och bolaget hamnar i listan "Not followed" under Companies.
 */
export async function unfollowCompany(slug: string, companyId: string): Promise<{ ok?: true; error?: string }> {
  const ctx = await getTenantContext(slug);
  const db = createAdminClient();
  const now = new Date().toISOString();
  const { error } = await db.from('companies').update({ in_sourcing: false, hyperfocus_at: null, hyperfocus_by: null, unfollowed_at: now, unfollowed_by: ctx.email })
    .eq('tenant_id', ctx.tenant.id).eq('id', companyId);
  if (error) return { error: error.message };
  const { data } = await db.from('events').update({ status: 'dismissed', handled_at: now, snoozed_until: null })
    .eq('tenant_id', ctx.tenant.id).eq('company_id', companyId).in('status', ['new', 'seen', 'snoozed']).select('id');
  const ids = (data ?? []).map((r) => r.id as string);
  if (ids.length) await db.from('event_actions').insert(ids.map((id) => ({ tenant_id: ctx.tenant.id, event_id: id, user_email: ctx.email, action: 'dismissed' })));
  refresh(slug, companyId);
  return { ok: true };
}

/** Följ bolaget igen: det läggs tillbaka i Signal Sourcing-audiencen. */
export async function followCompany(slug: string, companyId: string) {
  const ctx = await getTenantContext(slug);
  await createAdminClient().from('companies').update({ in_sourcing: true, unfollowed_at: null, unfollowed_by: null })
    .eq('tenant_id', ctx.tenant.id).eq('id', companyId);
  refresh(slug, companyId);
}

/** Raderar bolag som inte följs – med personer, signaler och aktiviteter, och i CRM:et om det är valt. Bara för admins, och bara bolag i listan "Not followed". */
export async function deleteUnfollowed(slug: string, ids: string[]): Promise<{ ok?: true; deleted?: number; crm?: string; error?: string }> {
  const ctx = await getTenantContext(slug);
  if (!ctx.canManage) return { error: 'Only admins can delete companies.' };
  const clean = [...new Set(ids.filter((x) => typeof x === 'string'))].slice(0, 1000);
  if (!clean.length) return { ok: true, deleted: 0 };
  try {
    const o = await deleteEverywhere(ctx.tenant.id, 'companies', clean, ctx.email, { onlyUnfollowed: true });
    refresh(slug);
    return { ok: true, deleted: o.deleted, crm: crmOutcomeText(o) };
  } catch (e: any) {
    refresh(slug);
    return { error: String(e?.message ?? e).slice(0, 300) };
  }
}
