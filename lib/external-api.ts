import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { dedupeKey, guessType, normalizeDomain } from './normalize';
import { baseScore, EVENT_TYPES, type EventType } from './scoring';
import { getIntake, readDetails, trimDetails } from './intake';
import { companyNameFromDomain, emailDomain, exactLike, findCompany, findContact, linkedinKey, type CompanyHow, type ContactHow } from './matching';

// API för kundens egna system (POST /api/v1/...). Allt är "upsert": posten matchas på systemets eget id
// (namespacat per API-nyckelns källa), annars domän/e-post/namn. Se docs/playdesc-api.md.

const str = (max = 500) => z.preprocess((v) => (v === '' || v === null ? undefined : typeof v === 'number' ? String(v) : v), z.string().max(max).optional());
const nstr = (max = 500) => z.preprocess((v) => (v === '' ? null : typeof v === 'number' ? String(v) : v), z.string().max(max).nullable().optional());

export const ContactIn = z.object({
  id: str(200), company_id: str(200), company_domain: str(), company_name: str(300),
  full_name: str(300), first_name: str(150), last_name: str(150),
  title: nstr(300), email: nstr(320), phone: nstr(60), mobile: nstr(60), linkedin_url: nstr(),
});
export const CompanyIn = z.object({
  id: str(200), name: str(300), domain: nstr(), country: nstr(100), description: nstr(5000), industry: nstr(200),
  employees: z.preprocess((v) => (v === '' ? null : v), z.coerce.number().int().min(0).nullable().optional()),
  linkedin_url: nstr(), owner_email: nstr(320),
  contacts: z.array(ContactIn.omit({ company_id: true, company_domain: true, company_name: true })).max(200).optional(),
});
const CompanyRef = z.object({ id: str(200), domain: str(), name: str(300) }).passthrough();
const ContactRef = z.object({ id: str(200), email: str(320), full_name: str(300), name: str(300), title: nstr(300), linkedin_url: nstr(), mobile: nstr(60) }).passthrough();

export const SignalIn = z.object({
  id: str(200),
  company: CompanyRef.optional(), company_id: str(200), company_domain: str(), company_name: str(300),
  contact: ContactRef.optional(), contact_id: str(200), contact_email: str(320),
  type: z.preprocess((v) => (v == null || v === '' ? undefined : String(v).toLowerCase()), z.string().optional()),
  title: z.string().min(1).max(500),
  summary: nstr(20000), url: nstr(2000), date: str(40),
  relevance: z.preprocess((v) => (v == null || v === '' ? undefined : String(v).toLowerCase()), z.enum(['strong', 'medium', 'weak']).optional()),
  about: z.preprocess((v) => { const t = String(v ?? '').toLowerCase(); return t === 'company' ? 'company' : t === 'contact' || t === 'person' ? 'contact' : undefined; }, z.enum(['company', 'contact']).optional()),
  details: z.any().optional(),
});
export const ActivityIn = z.object({
  id: str(200),
  type: z.preprocess((v) => String(v ?? '').toLowerCase(), z.enum(['email', 'call', 'meeting', 'linkedin', 'note', 'task', 'other'])),
  direction: z.preprocess((v) => (v == null || v === '' ? undefined : String(v).toLowerCase()), z.enum(['outbound', 'inbound']).optional()),
  subject: nstr(500), note: nstr(5000), outcome: nstr(200), actor: nstr(200), date: str(40),
  company: CompanyRef.optional(), company_id: str(200), company_domain: str(), company_name: str(300),
  contact: ContactRef.optional(), contact_id: str(200), contact_email: str(320),
  signal_id: str(200), playdesc_signal_id: str(64),
  signal_status: z.preprocess((v) => (v == null || v === '' ? undefined : String(v).toLowerCase()), z.enum(['new', 'handled', 'emailed', 'called', 'snoozed', 'dismissed']).optional()),
  handle_open_signals: z.boolean().optional(),
});

export type Result = { id?: string; status: 'created' | 'updated' | 'duplicate' | 'error'; playdesc_id?: string; company_id?: string; error?: string; how?: string };
type Db = SupabaseClient;

const friendly = (m: string) =>
  /companies_tenant_id_domain_key|\(tenant_id, domain\)/.test(m) ? 'another company already has this domain'
  : /external_uidx/.test(m) ? 'this id is already used by another record' : m;
const iso = (d?: string) => { const t = d ? new Date(d) : new Date(); return isNaN(t.getTime()) ? new Date().toISOString() : t.toISOString(); };

// ---------- Bolag ----------
export async function upsertCompanyExt(db: Db, tenantId: string, source: string, c: z.infer<typeof CompanyIn>): Promise<Result> {
  const domain = c.domain === null ? null : normalizeDomain(c.domain);
  const base = () => db.from('companies').select('id').eq('tenant_id', tenantId);
  let existing: { id: string } | null = null;
  let how: CompanyHow = 'new';
  if (c.id) existing = (await base().eq('external_source', source).eq('external_id', c.id).maybeSingle()).data;
  if (existing) how = 'domain';
  if (!existing) {
    const f = await findCompany(db, tenantId, { domain, name: c.name }, (await getIntake(tenantId)).match);
    if (f) { existing = { id: f.id }; how = f.how; }
  }
  if (!existing && !c.name) return { id: c.id, status: 'error', error: 'name is required when creating a new company' };
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (c.id) { patch.external_source = source; patch.external_id = c.id; }
  if (c.name) patch.name = c.name;
  if (c.domain !== undefined) patch.domain = domain;
  for (const k of ['country', 'description', 'industry', 'employees', 'linkedin_url'] as const) if (c[k] !== undefined) patch[k] = c[k];
  if (c.owner_email !== undefined) patch.owner_email = c.owner_email?.toLowerCase() ?? null;
  let id: string;
  if (existing) {
    const { error } = await db.from('companies').update(patch).eq('id', existing.id);
    if (error) return { id: c.id, status: 'error', error: friendly(error.message) };
    id = existing.id;
  } else {
    const { data, error } = await db.from('companies').insert({ ...patch, tenant_id: tenantId }).select('id').single();
    if (error) return { id: c.id, status: 'error', error: friendly(error.message) };
    id = data.id;
  }
  for (const p of c.contacts ?? []) await upsertContactExt(db, tenantId, source, p, id);
  return { id: c.id, status: existing ? 'updated' : 'created', playdesc_id: id, how };
}

/** Hittar (eller skapar, om namn finns) bolaget som en signal/aktivitet hänvisar till. */
async function resolveCompany(db: Db, tenantId: string, source: string, x: { company?: any; company_id?: string; company_domain?: string; company_name?: string }) {
  const ref = { ...(x.company ?? {}) };
  const id = ref.id ?? x.company_id, domain = ref.domain ?? x.company_domain, name = ref.name ?? x.company_name;
  if (!id && !domain && !name) return { error: 'company is required (company.id, company.domain or company.name)' };
  if (id && !domain && !name) {
    const { data } = await db.from('companies').select('id').eq('tenant_id', tenantId).eq('external_source', source).eq('external_id', id).maybeSingle();
    return data ? { id: data.id as string, how: 'domain' as CompanyHow } : { error: `company "${id}" not found – send it first (POST /api/v1/companies) or include company.name` };
  }
  const parsed = CompanyIn.safeParse({ ...ref, id, domain, name });
  if (!parsed.success) return { error: parsed.error.issues.map((i) => `company.${i.path.join('.')}: ${i.message}`).join('; ') };
  const r = await upsertCompanyExt(db, tenantId, source, parsed.data);
  return r.status === 'error' ? { error: r.error! } : { id: r.playdesc_id!, how: (r.how ?? 'domain') as CompanyHow };
}

// ---------- Kontakter ----------
export async function upsertContactExt(db: Db, tenantId: string, source: string, p: z.infer<typeof ContactIn> | any, companyIdKnown?: string): Promise<Result> {
  let companyId = companyIdKnown ?? null;
  if (!companyId && p.company_id) companyId = (await db.from('companies').select('id').eq('tenant_id', tenantId).eq('external_source', source).eq('external_id', p.company_id).maybeSingle()).data?.id ?? null;
  const cd = normalizeDomain(p.company_domain);
  if (!companyId && cd) companyId = (await db.from('companies').select('id').eq('tenant_id', tenantId).eq('domain', cd).maybeSingle()).data?.id ?? null;
  if (!companyId && p.company_name) companyId = (await db.from('companies').select('id').eq('tenant_id', tenantId).ilike('name', exactLike(p.company_name)).limit(1).maybeSingle()).data?.id ?? null;

  const email = p.email?.trim().toLowerCase() || null;
  const base = () => db.from('contacts').select('id, company_id').eq('tenant_id', tenantId);
  let existing: { id: string; company_id: string } | null = null;
  let how: ContactHow = 'new';
  if (p.id) existing = (await base().eq('external_source', source).eq('external_id', p.id).maybeSingle()).data;
  if (existing) how = 'email';
  const fullName = p.full_name ?? p.name ?? ([p.first_name, p.last_name].filter(Boolean).join(' ') || undefined);
  if (!existing) {
    const f = await findContact(db, tenantId, companyId, { email, linkedin_url: p.linkedin_url, full_name: fullName }, (await getIntake(tenantId)).match);
    if (f) { existing = { id: f.id, company_id: f.company_id }; how = f.how; }
  }
  if (!companyId && !existing) {
    // Inget känt bolag: använd e-postdomänen – matcha befintligt bolag eller skapa ett nytt.
    const d = emailDomain(email);
    if (d) {
      const r = await resolveCompany(db, tenantId, source, { company_domain: d, company_name: p.company_name ?? companyNameFromDomain(d) });
      if (!('error' in r)) companyId = r.id;
    }
  }
  if (!companyId && !existing) return { id: p.id, status: 'error', error: p.company_id || cd || p.company_name ? 'company not found – send the company first' : 'company_id, company_domain, company_name or a work email is required' };
  if (!existing && !fullName) return { id: p.id, status: 'error', error: 'full_name (or first_name + last_name) is required when creating a contact' };

  const row: Record<string, unknown> = {};
  if (p.id) { row.external_source = source; row.external_id = p.id; }
  if (companyId) row.company_id = companyId;
  if (fullName) row.full_name = fullName;
  if (p.title !== undefined) row.title = p.title;
  if (p.email !== undefined) row.email = email;
  if (p.mobile !== undefined || p.phone !== undefined) row.phone = p.mobile ?? p.phone ?? null;
  if (p.linkedin_url !== undefined) row.linkedin_url = p.linkedin_url;
  if (existing) {
    const { error } = await db.from('contacts').update(row).eq('id', existing.id);
    return error ? { id: p.id, status: 'error', error: friendly(error.message) } : { id: p.id, status: 'updated', playdesc_id: existing.id, how };
  }
  const { data, error } = await db.from('contacts').insert({ ...row, tenant_id: tenantId }).select('id').single();
  return error ? { id: p.id, status: 'error', error: friendly(error.message) } : { id: p.id, status: 'created', playdesc_id: data.id, how: 'new' };
}

async function resolveContact(db: Db, tenantId: string, source: string, companyId: string, x: { contact?: any; contact_id?: string; contact_email?: string }) {
  const ref = x.contact ?? {};
  const id = ref.id ?? x.contact_id, email = ref.email ?? x.contact_email;
  if (!id && !email && !ref.full_name && !ref.name && !ref.linkedin_url) return null;
  if (id && !email && !ref.full_name && !ref.name && !ref.linkedin_url) {
    const { data } = await db.from('contacts').select('id').eq('tenant_id', tenantId).eq('external_source', source).eq('external_id', id).maybeSingle();
    return data?.id ? { id: data.id as string, how: 'email' as ContactHow } : null;
  }
  const r = await upsertContactExt(db, tenantId, source, { ...ref, id, email, full_name: ref.full_name ?? ref.name ?? nameOf(email, ref.linkedin_url) }, companyId);
  return r.status === 'error' || !r.playdesc_id ? null : { id: r.playdesc_id, how: (r.how ?? 'new') as ContactHow };
}

function nameOf(email?: string, li?: string | null) {
  const local = email?.split('@')[0] ?? linkedinKey(li)?.split('/').pop();
  if (!local) return undefined;
  const parts = local.split(/[._-]+/).filter((x) => x && !/\d/.test(x));
  return parts.length ? parts.map((x) => x[0].toUpperCase() + x.slice(1)).join(' ') : undefined;
}

// ---------- Signaler ----------
export async function upsertSignalExt(db: Db, tenantId: string, source: string, s: z.infer<typeof SignalIn>): Promise<Result> {
  const intake = await getIntake(tenantId);
  let company: { id: string; how: CompanyHow } | { error: string };
  const ref = s.contact ?? {} as any;
  if (!s.company && !s.company_id && !s.company_domain && !s.company_name) {
    // Signal om en person utan bolag: använd bolaget där personen redan finns.
    const hit = await findContact(db, tenantId, null, { email: ref.email ?? s.contact_email, linkedin_url: ref.linkedin_url }, { ...intake.match, contact_name: false });
    const d = hit ? null : emailDomain(ref.email ?? s.contact_email);
    company = hit ? { id: hit.company_id, how: 'contact' }
      : d ? await resolveCompany(db, tenantId, source, { company_domain: d, company_name: companyNameFromDomain(d) })
      : { error: 'company is required (company.id, company.domain or company.name) unless contact.email is a work email or matches a person playdesc already knows' };
  } else company = await resolveCompany(db, tenantId, source, s);
  if ('error' in company) return { id: s.id, status: 'error', error: company.error };
  const contact = await resolveContact(db, tenantId, source, company.id, s);
  const contactId = contact?.id ?? null;
  const type: EventType = s.type && (EVENT_TYPES as readonly string[]).includes(s.type) ? (s.type as EventType) : guessType(`${s.type ?? ''} ${s.title}`);
  const occurred_at = iso(s.date);
  const fields = {
    company_id: company.id, contact_id: contactId, type, title: s.title, summary: s.summary ?? null, url: s.url ?? null,
    occurred_at, relevance: s.relevance ?? null, base_score: baseScore(type, 'api'),
  };
  if (s.id) {
    const { data: ex } = await db.from('events').select('id').eq('tenant_id', tenantId).eq('external_source', source).eq('external_id', s.id).maybeSingle();
    if (ex) {
      // Uppdatera bara fält som skickades med.
      const patch: Record<string, unknown> = { company_id: company.id, title: s.title };
      if (contactId) patch.contact_id = contactId;
      if (s.type) { patch.type = type; patch.base_score = fields.base_score; }
      if (s.summary !== undefined) patch.summary = s.summary;
      if (s.url !== undefined) patch.url = s.url;
      if (s.date) patch.occurred_at = occurred_at;
      if (s.relevance) patch.relevance = s.relevance;
      const { error } = await db.from('events').update(patch).eq('id', ex.id);
      return error ? { id: s.id, status: 'error', error: error.message } : { id: s.id, status: 'updated', playdesc_id: ex.id, company_id: company.id };
    }
  }
  const subject = s.about === 'contact' && contactId ? 'contact' : s.about === 'company' ? 'company' : type === 'leadership_change' && contactId ? 'contact' : 'company';
  const uncertain = (company.how !== 'domain' && company.how !== 'contact') || (contact && contact.how !== 'email' && contact.how !== 'linkedin');
  const details = s.details && typeof s.details === 'object' ? (Array.isArray(s.details) ? { items: s.details } : s.details) : readDetails({ details: s.details });
  const row = {
    ...fields, subject, details: trimDetails(details), match: { company: company.how, contact: contact?.how ?? null, notes: [] },
    review_status: intake.review === 'all' ? 'pending' : intake.review === 'off' ? null : uncertain ? 'pending' : null,
    tenant_id: tenantId, source: 'api', external_source: s.id ? source : null, external_id: s.id ?? null,
    dedupe_key: s.id ? `${company.id}|ext|${source}|${s.id}` : dedupeKey(company.id, { type, title: s.title, url: s.url ?? undefined, occurred_at }),
    raw: { via: 'api', source },
  };
  const { data, error } = await db.from('events').upsert(row, { onConflict: 'tenant_id,dedupe_key', ignoreDuplicates: true }).select('id');
  if (error) return { id: s.id, status: 'error', error: friendly(error.message) };
  if (!data?.length) return { id: s.id, status: 'duplicate', company_id: company.id };
  return { id: s.id, status: 'created', playdesc_id: data[0].id, company_id: company.id };
}

// ---------- Aktiviteter ----------
const STATUS_FOR: Record<string, string | undefined> = { email: 'emailed', call: 'called', meeting: 'called', linkedin: 'emailed' };

export async function upsertActivityExt(db: Db, tenantId: string, source: string, a: z.infer<typeof ActivityIn>): Promise<Result> {
  // Signal (valfri) – via systemets signal-id eller playdesc-id.
  let event: { id: string; company_id: string; contact_id: string | null } | null = null;
  if (a.playdesc_signal_id) event = (await db.from('events').select('id, company_id, contact_id').eq('tenant_id', tenantId).eq('id', a.playdesc_signal_id).maybeSingle()).data;
  else if (a.signal_id) event = (await db.from('events').select('id, company_id, contact_id').eq('tenant_id', tenantId).eq('external_source', source).eq('external_id', a.signal_id).maybeSingle()).data;
  if ((a.signal_id || a.playdesc_signal_id) && !event) return { id: a.id, status: 'error', error: 'signal not found' };

  let companyId = event?.company_id ?? null;
  if (!companyId) {
    const c = await resolveCompany(db, tenantId, source, a);
    if ('error' in c) return { id: a.id, status: 'error', error: c.error };
    companyId = c.id;
  }
  const contactId = (await resolveContact(db, tenantId, source, companyId, a)) ?? event?.contact_id ?? null;
  const row = {
    tenant_id: tenantId, company_id: companyId, contact_id: contactId, event_id: event?.id ?? null, source, external_id: a.id ?? null,
    type: a.type, direction: a.direction ?? null, subject: a.subject ?? null, note: a.note ?? null, outcome: a.outcome ?? null,
    actor: a.actor ?? null, occurred_at: iso(a.date),
  };
  let actId: string | null = null, created = true;
  if (a.id) {
    const { data: ex } = await db.from('activities').select('id').eq('tenant_id', tenantId).eq('source', source).eq('external_id', a.id).maybeSingle();
    if (ex) {
      const { error } = await db.from('activities').update(row).eq('id', ex.id);
      if (error) return { id: a.id, status: 'error', error: error.message };
      actId = ex.id; created = false;
    }
  }
  if (!actId) {
    const { data, error } = await db.from('activities').insert(row).select('id').single();
    if (error) return { id: a.id, status: 'error', error: error.message };
    actId = data.id;
  }

  // Uppdatera signalstatus: uttryckligen, eller automatiskt för en kopplad signal (mejl → Emailed, samtal/möte → Called).
  // Vid omsändning av en redan känd aktivitet ändras status bara om signal_status anges uttryckligen.
  const status = a.signal_status ?? (!created ? undefined : (event ? STATUS_FOR[a.type] : undefined) ?? (a.handle_open_signals ? STATUS_FOR[a.type] ?? 'dismissed' : undefined));
  if (status) {
    const now = new Date();
    const patch = { status, handled_at: status === 'new' ? null : now.toISOString(), snoozed_until: status === 'snoozed' ? new Date(now.getTime() + 7 * 86_400_000).toISOString() : null };
    let ids: string[] = [];
    if (event) ids = [event.id];
    else if (a.handle_open_signals) {
      const { data: open } = await db.from('events').select('id').eq('tenant_id', tenantId).eq('company_id', companyId).in('status', ['new', 'seen']).limit(200);
      ids = (open ?? []).map((e) => e.id);
    }
    if (ids.length) {
      await db.from('events').update(patch).eq('tenant_id', tenantId).in('id', ids);
      await db.from('event_actions').insert(ids.map((id) => ({ tenant_id: tenantId, event_id: id, user_email: a.actor || `api:${source}`, action: status })));
    }
  }
  return { id: a.id, status: created ? 'created' : 'updated', playdesc_id: actId ?? undefined, company_id: companyId };
}

/** Läser en lista ur body: en array, { <key>: [...] } eller ett enskilt objekt. */
export function itemsFrom(body: unknown, key: string): unknown[] | null {
  if (Array.isArray(body)) return body;
  if (body && typeof body === 'object') {
    const v = (body as Record<string, unknown>)[key] ?? (body as Record<string, unknown>).items ?? (body as Record<string, unknown>).data;
    return Array.isArray(v) ? v : [body];
  }
  return null;
}
