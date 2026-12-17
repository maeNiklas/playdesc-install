import 'server-only';
import { getIntegrationWithSecret } from '../integrations';
import { createAdminClient } from '../supabase/admin';
import { attioClient } from './attio';
import { hubspotClient } from './hubspot';

const clientFor = (provider: string, secret: string, config: Record<string, any>) =>
  provider === 'hubspot' ? hubspotClient(secret, config) : attioClient(secret, config);

export type DeleteOutcome = {
  deleted: number;
  /** Satt när kunden valt att radera i CRM:et också. */
  crm?: { label: string; deleted: number; failed: number; error?: string };
};

type Tomb = { object: 'company' | 'contact'; crm_id: string | null; domain: string | null; name: string | null };

/** Är radering i CRM:et påslaget för kunden? Ger CRM:ets namn i så fall. */
export async function crmDeleteSetting(tenantId: string): Promise<{ label: string; on: boolean } | null> {
  const i = await getIntegrationWithSecret(tenantId, { kind: 'crm' }).catch(() => null);
  if (!i) return null;
  return { label: i.provider === 'hubspot' ? 'HubSpot' : 'Attio', on: i.config?.deleteInCrm === true };
}

/**
 * Raderar bolag eller kontakter i playdesc. Allt som kom från CRM:et läggs på en spärrlista så att synken inte
 * hämtar tillbaka det, och om kunden valt det raderas posterna också i CRM:et.
 * Raderas ett bolag följer dess personer med i playdesc (och spärras), men i CRM:et raderas bara bolaget.
 * `onlyUnfollowed` begränsar till bolag i listan "Not followed".
 */
export async function deleteEverywhere(
  tenantId: string, object: 'companies' | 'contacts', ids: string[], userEmail: string, opts: { onlyUnfollowed?: boolean } = {},
): Promise<DeleteOutcome> {
  const db = createAdminClient();
  const integ = await getIntegrationWithSecret(tenantId, { kind: 'crm' }).catch(() => null);
  const provider = integ?.provider ?? null;
  const tombs: Tomb[] = [];
  const crmIds: string[] = [];
  let deleted = 0;

  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    if (object === 'companies') {
      let q = db.from('companies').select('id, name, domain, crm_id, contacts(crm_id, email, full_name)').eq('tenant_id', tenantId).in('id', chunk);
      if (opts.onlyUnfollowed) q = q.not('unfollowed_at', 'is', null);
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      const rows = (data ?? []) as any[];
      if (!rows.length) continue;
      for (const c of rows) {
        if (c.crm_id || c.domain) tombs.push({ object: 'company', crm_id: c.crm_id ?? null, domain: c.domain ?? null, name: c.name ?? null });
        if (c.crm_id) crmIds.push(c.crm_id);
        for (const p of (c.contacts ?? []) as any[]) {
          if (p.crm_id) tombs.push({ object: 'contact', crm_id: p.crm_id, domain: null, name: p.full_name ?? p.email ?? null });
        }
      }
      const { data: gone, error: delErr } = await db.from('companies').delete().eq('tenant_id', tenantId).in('id', rows.map((r) => r.id)).select('id');
      if (delErr) throw new Error(delErr.message);
      deleted += gone?.length ?? 0;
    } else {
      const { data, error } = await db.from('contacts').select('id, full_name, email, crm_id').eq('tenant_id', tenantId).in('id', chunk);
      if (error) throw new Error(error.message);
      const rows = (data ?? []) as any[];
      if (!rows.length) continue;
      for (const p of rows) {
        if (p.crm_id) { tombs.push({ object: 'contact', crm_id: p.crm_id, domain: null, name: p.full_name ?? p.email ?? null }); crmIds.push(p.crm_id); }
      }
      const { data: gone, error: delErr } = await db.from('contacts').delete().eq('tenant_id', tenantId).in('id', rows.map((r) => r.id)).select('id');
      if (delErr) throw new Error(delErr.message);
      deleted += gone?.length ?? 0;
    }
  }

  // Spärrlistan: med CRM-id (unikt per kund) eller bara domän för bolag som aldrig kom från CRM:et.
  const now = new Date().toISOString();
  const withId = tombs.filter((t) => t.crm_id);
  const domainOnly = tombs.filter((t) => !t.crm_id);
  for (let i = 0; i < withId.length; i += 500) {
    await db.from('crm_deleted').upsert(withId.slice(i, i + 500).map((t) => ({ tenant_id: tenantId, ...t, provider, deleted_at: now, deleted_by: userEmail })),
      { onConflict: 'tenant_id,object,crm_id', ignoreDuplicates: true });
  }
  for (let i = 0; i < domainOnly.length; i += 500) {
    await db.from('crm_deleted').insert(domainOnly.slice(i, i + 500).map((t) => ({ tenant_id: tenantId, ...t, provider, deleted_at: now, deleted_by: userEmail })));
  }

  const out: DeleteOutcome = { deleted };
  if (integ && integ.config?.deleteInCrm === true && crmIds.length) {
    const crm = clientFor(integ.provider, integ.secret, integ.config);
    try {
      const r = await crm.deleteRecords(object, [...new Set(crmIds)]);
      out.crm = { label: crm.label, deleted: r.deleted.length, failed: r.failed.length, error: r.failed[0]?.error };
      const kind = object === 'companies' ? 'company' : 'contact';
      for (let i = 0; i < r.deleted.length; i += 200) {
        await db.from('crm_deleted').update({ crm_deleted_at: now, crm_error: null }).eq('tenant_id', tenantId).eq('object', kind).in('crm_id', r.deleted.slice(i, i + 200));
      }
      for (const f of r.failed.slice(0, 200)) {
        await db.from('crm_deleted').update({ crm_error: f.error }).eq('tenant_id', tenantId).eq('object', kind).eq('crm_id', f.id);
      }
    } catch (e: any) {
      out.crm = { label: crm.label, deleted: 0, failed: crmIds.length, error: String(e?.message ?? e).slice(0, 200) };
    }
  }
  return out;
}

/** Det som synken ska hoppa över: raderade CRM-id per objekt och raderade bolags domäner. */
export async function loadDeleted(tenantId: string) {
  const db = createAdminClient();
  const companies = new Set<string>(), contacts = new Set<string>(), domains = new Set<string>();
  for (let from = 0; ; from += 1000) {
    const { data } = await db.from('crm_deleted').select('object, crm_id, domain').eq('tenant_id', tenantId).range(from, from + 999);
    for (const r of data ?? []) {
      if (r.object === 'company') { if (r.crm_id) companies.add(r.crm_id); if (r.domain) domains.add(r.domain); }
      else if (r.crm_id) contacts.add(r.crm_id);
    }
    if (!data || data.length < 1000) break;
  }
  return { companies, contacts, domains };
}

/** Text till användaren om hur raderingen i CRM:et gick. */
export function crmOutcomeText(o: DeleteOutcome): string {
  if (!o.crm) return '';
  if (!o.crm.failed) return ` Also deleted in ${o.crm.label}: ${o.crm.deleted}.`;
  return ` Deleted in ${o.crm.label}: ${o.crm.deleted}, failed: ${o.crm.failed}${o.crm.error ? ` (${o.crm.error})` : ''}.`;
}
