'use server';

import { revalidatePath } from 'next/cache';
import { getTenantContext } from '@/lib/auth';
import { evaluateCompanyFit } from '@/lib/fit';
import { syncCompanyFromCrm } from '@/lib/crm';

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
