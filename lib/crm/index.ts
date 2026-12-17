import 'server-only';
import { getIntegrationWithSecret, markIntegration } from '../integrations';
import { companyNameFromDomain, emailDomain } from '../matching';
import { normalizeDomain } from '../normalize';
import { createAdminClient } from '../supabase/admin';
import { attioClient } from './attio';
import { hubspotClient } from './hubspot';
import { loadDeleted } from './deletion';
import type { CrmClient } from './types';

export function crmClientFor(provider: string, secret: string, config: Record<string, any>): CrmClient {
  if (provider === 'hubspot') return hubspotClient(secret, config);
  if (provider === 'attio') return attioClient(secret, config);
  throw new Error('Unknown CRM');
}

export async function getCrm(tenantId: string) {
  const i = await getIntegrationWithSecret(tenantId, { kind: 'crm' });
  return i ? crmClientFor(i.provider, i.secret, i.config) : null;
}

export async function ensureCompanyInCrm(tenantId: string, companyId: string) {
  const crm = await getCrm(tenantId);
  if (!crm) throw new Error('No CRM is connected.');
  const db = createAdminClient();
  const { data: c } = await db.from('companies').select('id, name, domain, crm_id, contacts(id, full_name, title, email, crm_id)')
    .eq('tenant_id', tenantId).eq('id', companyId).single();
  if (!c) throw new Error('Company not found.');
  const crmId = c.crm_id ?? (await crm.findOrCreateCompany({ name: c.name, domain: c.domain }));
  const url = crm.companyUrl(crmId);
  await db.from('companies').update({ crm_id: crmId, crm_url: url }).eq('id', c.id);
  for (const p of (c.contacts ?? []) as any[]) {
    if (p.crm_id) continue;
    const pid = await crm.upsertContact({ companyCrmId: crmId, fullName: p.full_name, title: p.title, email: p.email }).catch(() => null);
    if (pid) await db.from('contacts').update({ crm_id: pid }).eq('id', p.id);
  }
  return { crmId, url, label: crm.label };
}

export async function logActivityToCrm(tenantId: string, eventId: string, action: 'emailed' | 'called', userEmail: string) {
  const crm = await getCrm(tenantId);
  if (!crm) return { logged: false };
  const db = createAdminClient();
  const { data: e } = await db.from('events').select('title, summary, url, type, company_id').eq('tenant_id', tenantId).eq('id', eventId).single();
  if (!e) return { logged: false };
  const { crmId } = await ensureCompanyInCrm(tenantId, e.company_id);
  const verb = action === 'emailed' ? 'Emailed' : 'Called';
  await crm.addNote(crmId, `playdesc: ${verb} after signal`, [
    `Signal: ${e.title}`, e.summary ? `Why: ${e.summary}` : '', e.url ? `Source: ${e.url}` : '', `By: ${userEmail}`,
  ].filter(Boolean).join('\n'));
  return { logged: true };
}

export async function syncFromCrm(tenantId: string, opts = { maxCompanies: 20000, maxContacts: 40000 }) {
  const i = await getIntegrationWithSecret(tenantId, { kind: 'crm' });
  if (!i) throw new Error('No CRM is connected.');
  const crm = crmClientFor(i.provider, i.secret, i.config);
  const db = createAdminClient();
  const now = new Date().toISOString();
  try {
    // Bolag och personer hämtas efter varandra, inte samtidigt – CRM:en (särskilt Attio) har gränser för hur ofta man får fråga.
    const companies = await crm.listCompanies(opts.maxCompanies);
    const [contacts, gone] = await Promise.all([crm.listContacts(opts.maxContacts), loadDeleted(tenantId)]);
    let skipped = 0;

    const existing: { id: string; domain: string | null; crm_id: string | null }[] = [];
    for (let from = 0; ; from += 1000) {
      const { data } = await db.from('companies').select('id, domain, crm_id').eq('tenant_id', tenantId).range(from, from + 999);
      existing.push(...(data ?? []));
      if (!data || data.length < 1000) break;
    }
    const byCrm = new Map(existing.filter((c) => c.crm_id).map((c) => [c.crm_id!, c]));
    const byDomain = new Map(existing.filter((c) => c.domain).map((c) => [c.domain!, c]));

    const seenDomains = new Set<string>();
    const rows: Record<string, unknown>[] = [];
    let linked = 0;
    for (const c of companies) {
      const domain = normalizeDomain(c.domain);
      // Raderat i playdesc – hämtas inte tillbaka.
      if (gone.companies.has(c.crmId) || (domain && gone.domains.has(domain))) { skipped++; continue; }
      if (domain) { if (seenDomains.has(domain)) continue; seenDomains.add(domain); }
      const match = byCrm.get(c.crmId) ?? (domain ? byDomain.get(domain) : undefined);
      if (match && match.crm_id && match.crm_id !== c.crmId) continue;
      if (match && !match.crm_id) {
        await db.from('companies').update({ crm_id: c.crmId }).eq('id', match.id);
        match.crm_id = c.crmId; linked++;
      }
      rows.push({
        tenant_id: tenantId, crm_id: c.crmId, name: c.name, domain, industry: c.industry, employees: c.employees,
        linkedin_url: c.linkedin, crm_url: crm.companyUrl(c.crmId), crm_synced_at: now, updated_at: now,
        ...(c.ownerEmail ? { owner_email: c.ownerEmail } : {}),
      });
    }
    for (const group of [rows.filter((r) => 'owner_email' in r), rows.filter((r) => !('owner_email' in r))]) {
      for (let k = 0; k < group.length; k += 500) {
        const { error } = await db.from('companies').upsert(group.slice(k, k + 500), { onConflict: 'tenant_id,crm_id' });
        if (error) throw new Error('Companies: ' + error.message);
      }
    }

    const idMap = new Map<string, string>();
    for (let from = 0; ; from += 1000) {
      const { data } = await db.from('companies').select('id, crm_id').eq('tenant_id', tenantId).not('crm_id', 'is', null).range(from, from + 999);
      for (const c of data ?? []) idMap.set(c.crm_id!, c.id);
      if (!data || data.length < 1000) break;
    }
    // Personer utan bolag i CRM:et: bolaget avgörs av e-postdomänen – befintligt bolag med domänen, annars skapas ett nytt.
    const { data: members } = await db.from('memberships').select('email').eq('tenant_id', tenantId);
    const ownDomains = new Set((members ?? []).map((m) => m.email?.split('@')[1]?.toLowerCase()).filter(Boolean));
    const kept = contacts.filter((p) => !gone.contacts.has(p.crmId) && !(p.companyCrmId && gone.companies.has(p.companyCrmId)));
    skipped += contacts.length - kept.length;
    const orphanDomains = [...new Set(kept.filter((p) => !(p.companyCrmId && idMap.has(p.companyCrmId))).map((p) => emailDomain(p.email)).filter((d) => d && !ownDomains.has(d) && !gone.domains.has(d)) as string[])];
    const byMailDomain = new Map<string, string>();
    for (let k = 0; k < orphanDomains.length; k += 200) {
      const chunk = orphanDomains.slice(k, k + 200);
      const { data } = await db.from('companies').select('id, domain').eq('tenant_id', tenantId).in('domain', chunk);
      for (const c of data ?? []) byMailDomain.set(c.domain!, c.id);
      const missing = chunk.filter((d) => !byMailDomain.has(d));
      if (missing.length) {
        const { data: created } = await db.from('companies')
          .upsert(missing.map((d) => ({ tenant_id: tenantId, domain: d, name: companyNameFromDomain(d), updated_at: now })), { onConflict: 'tenant_id,domain', ignoreDuplicates: true })
          .select('id, domain');
        for (const c of created ?? []) byMailDomain.set(c.domain!, c.id);
      }
    }
    const companyFor = (p: { companyCrmId?: string | null; email?: string | null }) =>
      (p.companyCrmId && idMap.get(p.companyCrmId)) || (emailDomain(p.email) ? byMailDomain.get(emailDomain(p.email)!) : undefined);
    const contactRows = kept.filter((p) => companyFor(p)).map((p) => ({
      tenant_id: tenantId, company_id: companyFor(p)!, crm_id: p.crmId, full_name: p.fullName,
      title: p.title, email: p.email?.toLowerCase() ?? null, phone: p.phone, linkedin_url: p.linkedin,
    }));
    for (let k = 0; k < contactRows.length; k += 500) {
      const { error } = await db.from('contacts').upsert(contactRows.slice(k, k + 500), { onConflict: 'tenant_id,crm_id' });
      if (error) throw new Error('Contacts: ' + error.message);
    }

    const stats = { companies: rows.length, contacts: contactRows.length, linked, owners: rows.filter((r) => r.owner_email).length, skippedDeleted: skipped };
    await markIntegration(tenantId, i.provider, { last_sync_at: now, last_error: null, config: { ...i.config, lastSync: stats } });
    return stats;
  } catch (e: any) {
    await markIntegration(tenantId, i.provider, { last_error: String(e?.message ?? e).slice(0, 500) });
    throw e;
  }
}

export type SyncFrequency = 'daily' | 'weekly' | 'manual';
export const SYNC_FREQUENCIES: { value: SyncFrequency; label: string }[] = [
  { value: 'daily', label: 'Once a day' },
  { value: 'weekly', label: 'Once a week' },
  { value: 'manual', label: 'Only when I ask (Sync now / Sync from CRM on a company)' },
];
/** Hur ofta CRM:et synkas automatiskt. Saknas valet gäller en gång per dygn. */
export const syncFrequency = (config: Record<string, any> | null | undefined): SyncFrequency =>
  config?.syncFrequency === 'weekly' || config?.syncFrequency === 'manual' ? config.syncFrequency : 'daily';

/** Är det dags för den automatiska synken? Cronen körs varje timme. */
export function syncIsDue(config: Record<string, any> | null | undefined, lastSyncAt: string | null, now = Date.now()) {
  const f = syncFrequency(config);
  if (f === 'manual') return false;
  // Senaste försöket räknas också, så att ett CRM som svarar med fel inte anropas varje timme.
  const last = Math.max(lastSyncAt ? Date.parse(lastSyncAt) : 0, config?.lastAttemptAt ? Date.parse(config.lastAttemptAt) : 0);
  const gap = (f === 'weekly' ? 7 * 24 : 24) * 3600_000 - 10 * 60_000;
  return !last || now - last >= gap;
}

/** Synkar ett enda bolag med dess personer från CRM:et (knappen på bolagskortet). */
export async function syncCompanyFromCrm(tenantId: string, companyId: string) {
  const i = await getIntegrationWithSecret(tenantId, { kind: 'crm' });
  if (!i) throw new Error('No CRM is connected.');
  const crm = crmClientFor(i.provider, i.secret, i.config);
  const db = createAdminClient();
  const { data: c } = await db.from('companies').select('id, domain, crm_id').eq('tenant_id', tenantId).eq('id', companyId).single();
  if (!c) throw new Error('Company not found.');
  const found = await crm.getCompany(c.crm_id, c.domain);
  if (!found) return { found: false as const, label: crm.label, contacts: 0 };
  const now = new Date().toISOString();
  const k = found.company;
  const domain = normalizeDomain(k.domain);
  const { error } = await db.from('companies').update({
    crm_id: k.crmId, crm_url: crm.companyUrl(k.crmId), crm_synced_at: now, updated_at: now, name: k.name,
    ...(k.industry ? { industry: k.industry } : {}), ...(k.employees ? { employees: k.employees } : {}),
    ...(k.linkedin ? { linkedin_url: k.linkedin } : {}), ...(k.ownerEmail ? { owner_email: k.ownerEmail } : {}),
    ...(!c.domain && domain ? { domain } : {}),
  }).eq('id', c.id);
  if (error) throw new Error(/unique|duplicate/i.test(error.message) ? `Another company in playdesc is already linked to this ${crm.label} record.` : error.message);
  const gone = await loadDeleted(tenantId);
  const rows = found.contacts.filter((p) => !gone.contacts.has(p.crmId)).map((p) => ({
    tenant_id: tenantId, company_id: c.id, crm_id: p.crmId, full_name: p.fullName,
    title: p.title, email: p.email?.toLowerCase() ?? null, phone: p.phone, linkedin_url: p.linkedin,
  }));
  for (let x = 0; x < rows.length; x += 500) {
    const { error: e } = await db.from('contacts').upsert(rows.slice(x, x + 500), { onConflict: 'tenant_id,crm_id' });
    if (e) throw new Error('Contacts: ' + e.message);
  }
  return { found: true as const, label: crm.label, contacts: rows.length, url: crm.companyUrl(k.crmId) };
}
