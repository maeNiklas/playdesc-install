import 'server-only';
import { firstInt, splitName, type CrmClient, type CrmDeleteResult, type CrmCompany, type CrmContact, type CrmInsight } from './types';

const API = 'https://api.hubapi.com';

export function hubspotClient(token: string, config: Record<string, any> = {}): CrmClient {
  async function hs(path: string, init: RequestInit = {}) {
    const r = await fetch(API + path, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
      cache: 'no-store',
    });
    if (!r.ok) throw new Error(`HubSpot ${r.status}: ${(await r.text()).slice(0, 240)}`);
    return r.status === 204 ? null : r.json();
  }

  async function owners(): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    let after: string | undefined;
    do {
      const d = await hs(`/crm/v3/owners?limit=100${after ? `&after=${after}` : ''}`);
      for (const o of d.results ?? []) if (o.email) map.set(String(o.id), String(o.email).toLowerCase());
      after = d.paging?.next?.after;
    } while (after);
    return map;
  }

  async function page<T>(path: string, max: number, map: (r: any) => T | null): Promise<T[]> {
    const out: T[] = [];
    let after: string | undefined;
    do {
      const d = await hs(`${path}${path.includes('?') ? '&' : '?'}limit=100${after ? `&after=${after}` : ''}`);
      for (const r of d.results ?? []) { const m = map(r); if (m) out.push(m); }
      after = d.paging?.next?.after;
    } while (after && out.length < max);
    return out.slice(0, max);
  }

  async function search(object: string, prop: string, value: string) {
    const d = await hs(`/crm/v3/objects/${object}/search`, {
      method: 'POST',
      body: JSON.stringify({ filterGroups: [{ filters: [{ propertyName: prop, operator: 'EQ', value }] }], limit: 1 }),
    });
    return d.results?.[0]?.id as string | undefined;
  }

  return {
    provider: 'hubspot',
    label: 'HubSpot',
    async test() {
      const d = await hs('/account-info/v3/details');
      return { account: `Portal ${d.portalId}`, config: { portalId: d.portalId, uiDomain: d.uiDomain ?? 'app.hubspot.com' } };
    },
    async listCompanies(max) {
      const own = await owners().catch(() => new Map<string, string>());
      return page<CrmCompany>(`/crm/v3/objects/companies?properties=${COMPANY_PROPS}`, max, (r) => toCompany(r, own));
    },
    async listContacts(max) {
      return page<CrmContact>(`/crm/v3/objects/contacts?properties=${CONTACT_PROPS}`, max, toContact);
    },
    async findOrCreateCompany({ name, domain }) {
      const found = domain ? await search('companies', 'domain', domain) : await search('companies', 'name', name);
      if (found) return found;
      const d = await hs('/crm/v3/objects/companies', { method: 'POST', body: JSON.stringify({ properties: { name, ...(domain ? { domain } : {}) } }) });
      return String(d.id);
    },
    async upsertContact({ companyCrmId, fullName, title, email }) {
      let id = email ? await search('contacts', 'email', email) : undefined;
      if (!id) {
        const { first, last } = splitName(fullName);
        const d = await hs('/crm/v3/objects/contacts', {
          method: 'POST',
          body: JSON.stringify({ properties: { firstname: first, lastname: last, ...(email ? { email } : {}), ...(title ? { jobtitle: title } : {}) } }),
        });
        id = String(d.id);
      }
      await hs(`/crm/v4/objects/contacts/${id}/associations/default/companies/${companyCrmId}`, { method: 'PUT' }).catch(() => null);
      return id;
    },
    async addNote(companyCrmId, title, body) {
      const html = `<p><strong>${esc(title)}</strong></p>${body.split('\n').map((l) => `<p>${esc(l)}</p>`).join('')}`;
      await hs('/crm/v3/objects/notes', {
        method: 'POST',
        body: JSON.stringify({
          properties: { hs_timestamp: new Date().toISOString(), hs_note_body: html },
          associations: [{ to: { id: companyCrmId }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 190 }] }],
        }),
      });
    },
    async getCompany(crmId, domain) {
      const id = crmId ?? (domain ? await search('companies', 'domain', domain) : undefined);
      if (!id) return null;
      let c: any;
      try { c = await hs(`/crm/v3/objects/companies/${id}?properties=${COMPANY_PROPS}&associations=contacts`); }
      catch (e: any) { if (/HubSpot 404/.test(String(e?.message))) return null; throw e; }
      const own = new Map<string, string>();
      const ownerId = c.properties?.hubspot_owner_id;
      if (ownerId) { const o = await hs(`/crm/v3/owners/${ownerId}`).catch(() => null); if (o?.email) own.set(String(ownerId), String(o.email).toLowerCase()); }
      const company = toCompany(c, own);
      if (!company) return null;
      const ids = ((c.associations?.contacts?.results ?? []) as any[]).map((r) => String(r.id));
      const contacts: CrmContact[] = [];
      for (let i = 0; i < ids.length && i < 1000; i += 100) {
        const d = await hs('/crm/v3/objects/contacts/batch/read', { method: 'POST', body: JSON.stringify({ properties: CONTACT_PROPS.split(','), inputs: ids.slice(i, i + 100).map((x) => ({ id: x })) }) });
        for (const r of d.results ?? []) { const m = toContact(r); if (m) contacts.push({ ...m, companyCrmId: company.crmId }); }
      }
      return { company, contacts };
    },
    async deleteRecords(object, ids) {
      // HubSpot arkiverar (raderar) upp till 100 poster per anrop; de hamnar i HubSpots papperskorg i 90 dagar.
      const out: CrmDeleteResult = { deleted: [], failed: [] };
      for (let i = 0; i < ids.length; i += 100) {
        const chunk = ids.slice(i, i + 100);
        try {
          await hs(`/crm/v3/objects/${object}/batch/archive`, { method: 'POST', body: JSON.stringify({ inputs: chunk.map((id) => ({ id })) }) });
          out.deleted.push(...chunk);
        } catch (e: any) {
          out.failed.push(...chunk.map((id) => ({ id, error: String(e?.message ?? e).slice(0, 200) })));
        }
      }
      return out;
    },
    companyUrl(id) {
      return `https://${config.uiDomain ?? 'app.hubspot.com'}/contacts/${config.portalId}/record/0-2/${id}`;
    },
    async companyInsight(crmId, domain) {
      const out: CrmInsight = { found: false, facts: {}, deals: [], timeline: [], warnings: [] };
      const id = crmId ?? (domain ? await search('companies', 'domain', domain).catch(() => undefined) : undefined);
      if (!id) return out;
      const props = 'name,lifecyclestage,hs_lead_status,hubspot_owner_id,notes_last_contacted,notes_last_updated,hs_last_sales_activity_timestamp,num_associated_deals,num_associated_contacts,createdate,total_revenue';
      const c = await hs(`/crm/v3/objects/companies/${id}?properties=${props}&associations=deals,notes,calls,emails,meetings`);
      out.found = true; out.crmId = String(id); out.url = this.companyUrl(String(id));
      const p = c.properties ?? {};
      const label: Record<string, string> = { lifecyclestage: 'Lifecycle stage', hs_lead_status: 'Lead status', notes_last_contacted: 'Last contacted', notes_last_updated: 'Last activity',
        hs_last_sales_activity_timestamp: 'Last sales activity', num_associated_deals: 'Deals', num_associated_contacts: 'Contacts in CRM', createdate: 'Created in CRM', total_revenue: 'Total revenue' };
      for (const [k, l] of Object.entries(label)) if (p[k]) out.facts[l] = String(p[k]);
      if (p.hubspot_owner_id) {
        const o = await hs(`/crm/v3/owners/${p.hubspot_owner_id}`).catch(() => null);
        out.facts['Owner'] = o ? [o.firstName, o.lastName].filter(Boolean).join(' ') + (o.email ? ` <${o.email}>` : '') : String(p.hubspot_owner_id);
      }
      const ids = (k: string) => ((c.associations?.[k]?.results ?? []) as any[]).map((r) => String(r.id)).slice(-40);
      const batch = async (obj: string, list: string[], properties: string[]) => {
        if (!list.length) return [] as any[];
        const d = await hs(`/crm/v3/objects/${obj}/batch/read`, { method: 'POST', body: JSON.stringify({ properties, inputs: list.map((x) => ({ id: x })) }) });
        return (d.results ?? []) as any[];
      };
      const strip = (h: unknown) => String(h ?? '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 400);
      const tasks: Promise<void>[] = [];
      tasks.push(batch('deals', ids('deals'), ['dealname', 'dealstage', 'amount', 'closedate', 'pipeline']).then(async (rows) => {
        let stages = new Map<string, string>();
        try {
          const pl = await hs('/crm/v3/pipelines/deals');
          stages = new Map((pl.results ?? []).flatMap((x: any) => (x.stages ?? []).map((s: any) => [String(s.id), String(s.label)])));
        } catch { /* etiketter saknas – visa id */ }
        out.deals = rows.map((r) => ({ name: r.properties?.dealname ?? 'Deal', stage: stages.get(String(r.properties?.dealstage)) ?? String(r.properties?.dealstage ?? ''),
          amount: r.properties?.amount ?? null, closeDate: r.properties?.closedate ?? null }));
      }).catch((e) => { out.warnings.push(`Deals: ${String(e.message).slice(0, 120)}`); }));
      const eng: [string, string, string[], (p: any) => string][] = [
        ['notes', 'Note', ['hs_note_body', 'hs_timestamp'], (x) => strip(x.hs_note_body)],
        ['calls', 'Call', ['hs_call_title', 'hs_call_body', 'hs_timestamp'], (x) => strip(`${x.hs_call_title ?? ''} ${x.hs_call_body ?? ''}`)],
        ['emails', 'Email', ['hs_email_subject', 'hs_email_text', 'hs_email_direction', 'hs_timestamp'], (x) => strip(`${x.hs_email_direction ?? ''} ${x.hs_email_subject ?? ''}: ${x.hs_email_text ?? ''}`)],
        ['meetings', 'Meeting', ['hs_meeting_title', 'hs_meeting_body', 'hs_meeting_outcome', 'hs_timestamp'], (x) => strip(`${x.hs_meeting_title ?? ''} ${x.hs_meeting_outcome ?? ''} ${x.hs_meeting_body ?? ''}`)],
      ];
      for (const [obj, kind, properties, text] of eng) {
        tasks.push(batch(obj, ids(obj), properties).then((rows) => {
          for (const r of rows) out.timeline.push({ date: String(r.properties?.hs_timestamp ?? r.createdAt ?? ''), kind, text: text(r.properties ?? {}) });
        }).catch((e) => { out.warnings.push(`${kind}s: ${String(e.message).slice(0, 120)}`); }));
      }
      await Promise.all(tasks);
      out.timeline = out.timeline.filter((t) => t.text).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 15);
      return out;
    },
  };
}

const COMPANY_PROPS = 'name,domain,industry,numberofemployees,hubspot_owner_id,linkedin_company_page';
const CONTACT_PROPS = 'firstname,lastname,email,jobtitle,phone,mobilephone,hs_linkedin_url,associatedcompanyid';

function toCompany(r: any, own: Map<string, string>): CrmCompany | null {
  const p = r.properties ?? {};
  if (!p.name && !p.domain) return null;
  return {
    crmId: String(r.id), name: p.name || p.domain, domain: p.domain || null, industry: p.industry || null,
    employees: firstInt(p.numberofemployees), ownerEmail: p.hubspot_owner_id ? own.get(String(p.hubspot_owner_id)) ?? null : null,
    linkedin: p.linkedin_company_page || null,
  };
}

function toContact(r: any): CrmContact | null {
  const p = r.properties ?? {};
  const fullName = [p.firstname, p.lastname].filter(Boolean).join(' ') || p.email;
  if (!fullName) return null;
  return {
    crmId: String(r.id), companyCrmId: p.associatedcompanyid ? String(p.associatedcompanyid) : null, fullName,
    title: p.jobtitle || null, email: p.email || null, phone: p.phone || p.mobilephone || null, linkedin: p.hs_linkedin_url || null,
  };
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
