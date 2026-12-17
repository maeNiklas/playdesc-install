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
