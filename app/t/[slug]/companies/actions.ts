'use server';

import { revalidatePath } from 'next/cache';
import { getTenantContext } from '@/lib/auth';
import { evaluateCompanyFit } from '@/lib/fit';
import { syncCompanyFromCrm } from '@/lib/crm';

/** Hämtar org.nr, omsättning och resultat från allabolag.se för bolaget. */
export async function enrichAllabolag(slug: string, companyId: string): Promise<{ ok?: string; error?: string }> {
  const ctx = await getTenantContext(slug);
  try {
    const { enrichFromAllabolag, fmtTkr } = await import('@/lib/allabolag');
    const r = await enrichFromAllabolag(ctx.tenant.id, companyId, ctx.email);
    revalidatePath(`/t/${slug}`, 'layout');
    if (!r.found) return { error: r.reason };
    const parts = [`Org. nr ${r.org_number}`, r.revenue_tkr != null && `revenue ${fmtTkr(r.revenue_tkr)}`, r.profit_tkr != null && `profit ${fmtTkr(r.profit_tkr)}`].filter(Boolean).join(', ');
    return { ok: `Found on allabolag.se: ${parts}${r.year ? ` (${r.year})` : ''}.${r.bonus ? ` Revenue matches your ICP: +${r.bonus} points on the fit grade.` : ''}` };
  } catch (e: any) {
    return { error: String(e?.message ?? e).slice(0, 300) };
  }
}

export async function evaluateFit(slug: string, companyId: string) {
  const ctx = await getTenantContext(slug);
  try {
    const r = await evaluateCompanyFit(ctx.tenant.id, ctx.tenant.name, companyId, ctx.email);
    revalidatePath(`/t/${slug}`, 'layout');
    return { ok: true as const, score: r.score, grade: r.grade };
  } catch (e: any) {
    return { error: String(e?.message ?? e).slice(0, 300) };
  }
}

/** Synkar just det här bolaget med dess personer från det kopplade CRM:et. */
export async function syncCompanyCrm(slug: string, companyId: string): Promise<{ ok?: string; error?: string }> {
  const ctx = await getTenantContext(slug);
  try {
    const r = await syncCompanyFromCrm(ctx.tenant.id, companyId);
    revalidatePath(`/t/${slug}/companies/${companyId}`);
    if (!r.found) return { error: `This company was not found in ${r.label} (no CRM link and no matching domain).` };
    return { ok: `Synced from ${r.label}: company details and ${r.contacts} ${r.contacts === 1 ? 'person' : 'people'}.` };
  } catch (e: any) {
    return { error: String(e?.message ?? e).slice(0, 300) };
  }
}

/** Lägger ett bolag i karantän: ingen på bolaget kontaktas (mejl, LinkedIn, ringlistor) och anledningen visas överallt. */
export async function quarantineCompany(slug: string, companyId: string, fd: FormData) {
  const ctx = await getTenantContext(slug);
  const reason = String(fd.get('reason') ?? '').trim().slice(0, 500);
  if (!reason) return;
  await ctx.supabase.from('companies').update({ quarantined_at: new Date().toISOString(), quarantine_reason: reason, quarantined_by: ctx.email })
    .eq('tenant_id', ctx.tenant.id).eq('id', companyId);
  revalidatePath(`/t/${slug}`, 'layout');
}

/** Tar bort karantänen – bolaget kan kontaktas igen. */
export async function liftQuarantine(slug: string, companyId: string) {
  const ctx = await getTenantContext(slug);
  await ctx.supabase.from('companies').update({ quarantined_at: null, quarantine_reason: null, quarantined_by: null })
    .eq('tenant_id', ctx.tenant.id).eq('id', companyId);
  revalidatePath(`/t/${slug}`, 'layout');
}

/** Karantän från klientkomponenter: reason = null tar bort karantänen. */
export async function setCompanyQuarantine(slug: string, companyId: string, reason: string | null): Promise<{ ok?: true; error?: string }> {
  const ctx = await getTenantContext(slug);
  const r = reason?.trim().slice(0, 500) ?? null;
  if (reason !== null && !r) return { error: 'Write why the company should not be contacted.' };
  const patch = r ? { quarantined_at: new Date().toISOString(), quarantine_reason: r, quarantined_by: ctx.email } : { quarantined_at: null, quarantine_reason: null, quarantined_by: null };
  const { error } = await ctx.supabase.from('companies').update(patch).eq('tenant_id', ctx.tenant.id).eq('id', companyId);
  if (error) return { error: error.message };
  revalidatePath(`/t/${slug}`, 'layout');
  return { ok: true };
}
