import 'server-only';
import { firstInt, splitName, type CrmClient, type CrmDeleteResult, type CrmCompany, type CrmContact, type CrmInsight } from './types';

const API = 'https://api.attio.com/v2';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Retry-After kan vara sekunder eller ett datum. Högst en minut. */
function retryAfterMs(h: string | null): number | null {
  if (!h) return null;
  const s = Number(h);
  const ms = Number.isFinite(s) ? s * 1000 : Date.parse(h) - Date.now();
  return Number.isFinite(ms) && ms > 0 ? Math.min(ms, 60_000) : null;
}

export function attioClient(token: string, config: Record<string, any> = {}): CrmClient {
  async function at(path: string, init: RequestInit = {}) {
    // Attio begränsar hur ofta (tunga) sökfrågor får köras. Vid 429 väntar vi – så länge Attio säger, annars allt längre – och försöker igen.
    for (let attempt = 0; ; attempt++) {
      const r = await fetch(API + path, {
        ...init,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
        cache: 'no-store',
      });
      if (r.status === 429 && attempt < 6) {
        await sleep(retryAfterMs(r.headers.get('retry-after')) ?? Math.min(20_000, 1000 * 2 ** attempt));
        continue;
      }
      if (!r.ok) throw new Error(`Attio ${r.status}: ${(await r.text()).slice(0, 240)}`);
      return r.status === 204 ? null : r.json();
    }
  }

  async function query(object: string, max: number) {
    const out: any[] = [];
    for (let offset = 0; out.length < max; offset += 500) {
      const d = await at(`/objects/${object}/records/query`, { method: 'POST', body: JSON.stringify({ limit: 500, offset }) });
      const rows = d.data ?? [];
      out.push(...rows);
      if (rows.length < 500) break;
      await sleep(250); // lugnt tempo mellan sidorna, så att Attios gräns för sökfrågor inte nås
    }
    return out.slice(0, max);
  }

  async function members(): Promise<Map<string, string>> {
    const d = await at('/workspace_members');
    return new Map((d.data ?? []).map((m: any) => [String(m.id?.workspace_member_id), String(m.email_address ?? '').toLowerCase()]));
  }

  return {
    provider: 'attio',
    label: 'Attio',
    async test() {
      const d = await at('/self');
      if (d.active === false) throw new Error('The Attio key is not active.');
      return { account: d.workspace_name ?? d.workspace_slug ?? 'Attio', config: { workspaceSlug: d.workspace_slug } };
    },
    async listCompanies(max) {
      const mem = await members().catch(() => new Map<string, string>());
      return (await query('companies', max)).map((r) => toCompany(r, mem)).filter(Boolean) as CrmCompany[];
    },
    async listContacts(max) {
      return (await query('people', max)).map(toContact).filter(Boolean) as CrmContact[];
    },
    async findOrCreateCompany({ name, domain }) {
      if (domain) {
        const d = await at('/objects/companies/records?matching_attribute=domains', {
          method: 'PUT', body: JSON.stringify({ data: { values: { domains: [domain] } } }),
        });
        return String(d.data.id.record_id);
      }
      const d = await at('/objects/companies/records', { method: 'POST', body: JSON.stringify({ data: { values: { name } } }) });
      return String(d.data.id.record_id);
    },
    async upsertContact({ companyCrmId, fullName, title, email }) {
      if (!email) return null;
      const { first, last } = splitName(fullName);
      const d = await at('/objects/people/records?matching_attribute=email_addresses', {
        method: 'PUT',
        body: JSON.stringify({ data: { values: {
          email_addresses: [email],
          name: [{ first_name: first, last_name: last, full_name: fullName }],
          ...(title ? { job_title: title } : {}),
          company: [{ target_object: 'companies', target_record_id: companyCrmId }],
        } } }),
      });
      return String(d.data.id.record_id);
    },
    async addNote(companyCrmId, title, body) {
      await at('/notes', {
        method: 'POST',
        body: JSON.stringify({ data: { parent_object: 'companies', parent_record_id: companyCrmId, title, format: 'plaintext', content: body } }),
      });
    },
    async getCompany(crmId, domain) {
      let id = crmId;
      if (!id && domain) {
        const d = await at('/objects/companies/records/query', { method: 'POST', body: JSON.stringify({ filter: { domains: { domain: { $eq: domain } } }, limit: 1 }) });
        id = d?.data?.[0]?.id?.record_id ?? null;
      }
      if (!id) return null;
      let r: any;
      try { r = await at(`/objects/companies/records/${encodeURIComponent(id)}`); }
      catch (e: any) { if (/Attio 404/.test(String(e?.message))) return null; throw e; }
      const mem = await members().catch(() => new Map<string, string>());
      const company = toCompany(r.data, mem);
      if (!company) return null;
      const contacts: CrmContact[] = [];
      for (let offset = 0; offset < 2000; offset += 500) {
        const d = await at('/objects/people/records/query', { method: 'POST', body: JSON.stringify({ filter: { company: { target_record_id: { $eq: company.crmId } } }, limit: 500, offset }) });
        const rows = d.data ?? [];
        for (const p of rows) { const m = toContact(p); if (m) contacts.push(m); }
        if (rows.length < 500) break;
      }
      return { company, contacts };
    },
    async deleteRecords(object, ids) {
      const out: CrmDeleteResult = { deleted: [], failed: [] };
      const path = object === 'companies' ? 'companies' : 'people';
      for (let i = 0; i < ids.length; i += 5) {
        await Promise.all(ids.slice(i, i + 5).map(async (id) => {
          try { await at(`/objects/${path}/records/${encodeURIComponent(id)}`, { method: 'DELETE' }); out.deleted.push(id); }
          catch (e: any) {
            const msg = String(e?.message ?? e);
            if (/Attio 404/.test(msg)) out.deleted.push(id); else out.failed.push({ id, error: msg.slice(0, 200) });
          }
        }));
      }
      return out;
    },
    companyUrl(id) {
      return `https://app.attio.com/${config.workspaceSlug ?? ''}/company/${id}`;
    },
    async companyInsight(crmId, domain) {
      const out: CrmInsight = { found: false, facts: {}, deals: [], timeline: [], warnings: [] };
      let id = crmId;
      if (!id && domain) {
        const d = await at('/objects/companies/records/query', { method: 'POST', body: JSON.stringify({ filter: { domains: { domain: { $eq: domain } } }, limit: 1 }) }).catch(() => null);
        id = d?.data?.[0]?.id?.record_id ?? null;
      }
      if (!id) return out;
      const r = await at(`/objects/companies/records/${id}`);
      out.found = true; out.crmId = String(id); out.url = this.companyUrl(String(id));
      const v = r.data?.values ?? {};
      const val = (x: any): string | null => {
        const f = Array.isArray(x) ? x[0] : x;
        if (!f) return null;
        return String(f.value ?? f.option?.title ?? f.status?.title ?? f.interacted_at ?? f.full_name ?? f.domain ?? f.currency_value ?? '') || null;
      };
      const pick: Record<string, string> = { first_interaction: 'First interaction', last_interaction: 'Last interaction', next_calendar_interaction: 'Next meeting',
        strongest_connection_strength: 'Connection strength', categories: 'Category', employee_range: 'Employees' };
      for (const [k, l] of Object.entries(pick)) { const s = val(v[k]); if (s) out.facts[l] = s; }
      const li = Array.isArray(v.last_interaction) ? v.last_interaction[0] : null;
      if (li?.owner_actor?.id) out.facts['Last interaction by'] = String(li.owner_actor.id);
      const owner = v.owner?.[0]?.referenced_actor_id;
      if (owner) { const mem = await members().catch(() => new Map<string, string>()); out.facts['Owner'] = mem.get(String(owner)) ?? String(owner); }
      try {
        const n = await at(`/notes?parent_object=companies&parent_record_id=${id}&limit=20`);
        for (const x of n.data ?? []) out.timeline.push({ date: String(x.created_at ?? ''), kind: 'Note', text: `${x.title ?? ''}: ${String(x.content_plaintext ?? '').slice(0, 400)}`.trim() });
      } catch (e: any) { out.warnings.push(`Notes: ${String(e.message).slice(0, 120)}`); }
      try {
        const d = await at('/objects/deals/records/query', { method: 'POST', body: JSON.stringify({ filter: { associated_company: { target_record_id: { $eq: id } } }, limit: 20 }) });
        out.deals = (d.data ?? []).map((x: any) => ({ name: val(x.values?.name) ?? 'Deal', stage: val(x.values?.stage) ?? '', amount: val(x.values?.value), closeDate: val(x.values?.close_date) }));
      } catch { /* inget deals-objekt i arbetsytan */ }
      out.timeline.sort((a, b) => b.date.localeCompare(a.date));
      out.timeline = out.timeline.slice(0, 15);
      return out;
    },
  };
}

function toCompany(r: any, mem: Map<string, string>): CrmCompany | null {
  const v = r?.values ?? {};
  const name = v.name?.[0]?.value ?? v.domains?.[0]?.domain;
  if (!name) return null;
  const owner = v.owner?.[0]?.referenced_actor_id;
  return {
    crmId: String(r.id?.record_id), name, domain: v.domains?.[0]?.domain ?? null,
    industry: v.categories?.[0]?.option?.title ?? null, employees: firstInt(v.employee_range?.[0]?.option?.title),
    ownerEmail: owner ? mem.get(String(owner)) ?? null : null, linkedin: v.linkedin?.[0]?.value ?? null,
  };
}

function toContact(r: any): CrmContact | null {
  const v = r?.values ?? {};
  const email = v.email_addresses?.[0]?.email_address ?? null;
  const fullName = v.name?.[0]?.full_name || [v.name?.[0]?.first_name, v.name?.[0]?.last_name].filter(Boolean).join(' ') || email;
  if (!fullName) return null;
  return {
    crmId: String(r.id?.record_id), companyCrmId: v.company?.[0]?.target_record_id ?? null, fullName,
    title: v.job_title?.[0]?.value ?? null, email,
    phone: v.phone_numbers?.[0]?.original_phone_number ?? v.phone_numbers?.[0]?.phone_number ?? null,
    linkedin: v.linkedin?.[0]?.value ?? null,
  };
}
