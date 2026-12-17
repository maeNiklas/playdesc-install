import { track, trackError } from '@/lib/tenant-jobs';
import 'server-only';
import { getAi } from './ai';
import { contextAsText, getTenantContextDoc, listContextFiles } from './context';
import { evaluateCompanyFit } from './fit';
import { createAdminClient } from './supabase/admin';

/**
 * Kör ICP-bedömning automatiskt på bolag som fått signaler men saknar bedömning.
 * Hoppar tyst över om ingen AI är kopplad eller Context saknas. Körs efter att svaret skickats (after()).
 */
export async function autoEvaluateFit(tenantId: string, companyIds: string[], opts: { max?: number; deadline?: number } = {}) {
  const ids = [...new Set(companyIds.filter(Boolean))];
  if (!ids.length) return { evaluated: 0, skipped: 'none' };
  const db = createAdminClient();
  const [ai, doc, files, { data: tenant }] = await Promise.all([
    getAi(tenantId), getTenantContextDoc(tenantId), listContextFiles(tenantId),
    db.from('tenants').select('name').eq('id', tenantId).maybeSingle(),
  ]);
  if (!ai) return { evaluated: 0, skipped: 'no_ai' };
  if (!contextAsText(doc) && !files.length) return { evaluated: 0, skipped: 'no_context' };
  const staleLock = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  let evaluated = 0;
  for (const id of ids) {
    if (evaluated >= (opts.max ?? 5) || (opts.deadline && Date.now() > opts.deadline)) break;
    // Lås: bara bolag utan betyg och utan pågående (färsk) begäran.
    const { data: locked } = await db.from('companies').update({ fit_requested_at: new Date().toISOString() })
      .eq('tenant_id', tenantId).eq('id', id).is('fit_score', null)
      .or(`fit_requested_at.is.null,fit_requested_at.lt.${staleLock}`).select('id').maybeSingle();
    if (!locked) continue;
    try { await evaluateCompanyFit(tenantId, tenant?.name ?? 'the customer', id, 'auto (new signal)'); evaluated++; }
    catch { /* försöks igen av den dagliga uppsamlingen */ }
  }
  return { evaluated };
}

/** Daglig uppsamling: bolag med signaler senaste 60 dagarna som fortfarande saknar ICP-bedömning. */
export async function catchUpFit(deadline: number) {
  const db = createAdminClient();
  const since = new Date(Date.now() - 60 * 86_400_000).toISOString();
  const { data: evs } = await db.from('events').select('tenant_id, company_id, companies!inner(fit_score)')
    .gte('occurred_at', since).is('companies.fit_score', null).limit(500);
  const byTenant = new Map<string, string[]>();
  for (const e of (evs ?? []) as any[]) byTenant.set(e.tenant_id, [...(byTenant.get(e.tenant_id) ?? []), e.company_id]);
  let total = 0;
  for (const [tenantId, ids] of byTenant) {
    if (Date.now() > deadline) break;
    try {
      const r = await autoEvaluateFit(tenantId, ids, { max: 20, deadline });
      total += r.evaluated;
      track(tenantId, 'icp_evaluated', r.evaluated);
    } catch (e: any) { trackError(tenantId, `ICP evaluation failed: ${String(e?.message ?? e)}`); }
  }
  return { evaluated: total };
}
