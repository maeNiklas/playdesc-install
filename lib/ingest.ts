import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { dedupeKey, normalizeDomain, type NormalizedEvent } from './normalize.ts';

type CompanyIn = NormalizedEvent['company'];
type ContactIn = NonNullable<NormalizedEvent['contact']>;
import { baseScore } from './scoring.ts';
import { getIntake, trimDetails, type IntakeSettings } from './intake';
import { cleanName, companyNameFromDomain, emailDomain, findCompany, findContact, type CompanyHow, type ContactHow, type MatchInfo } from './matching';
import { createAdminClient } from './supabase/admin';

export type IngestResult = { status: 'created' | 'duplicate' | 'error'; event_id?: string; company_id?: string; error?: string };

type Rules = IntakeSettings['match'];

/** Hittar bolaget enligt matchningsreglerna (domän → exakt namn) eller skapar det. */
export async function matchCompany(db: SupabaseClient, tenantId: string, c: CompanyIn, rules: Rules): Promise<{ id: string; how: CompanyHow; note?: string }> {
  const domain = normalizeDomain(c.domain);
  const patch: Record<string, unknown> = { name: cleanName(c.name), updated_at: new Date().toISOString() };
  for (const k of ['hubspot_company_id', 'industry', 'employees', 'linkedin_url', 'icp_fit', 'country', 'description'] as const) {
    if (c[k] !== undefined) patch[k] = c[k];
  }
  if (c.owner_email) patch.owner_email = c.owner_email.toLowerCase();

  let found = await findCompany(db, tenantId, { domain, name: c.name }, rules);
  if (!found && c.hubspot_company_id) {
    const { data } = await db.from('companies').select('id, domain').eq('tenant_id', tenantId).eq('hubspot_company_id', c.hubspot_company_id).maybeSingle();
    if (data) found = { id: data.id, how: 'domain', domain: data.domain };
  }
  if (found) {
    // Ett namnmatchat bolag utan domän får domänen från signalen.
    if (domain && !found.domain) patch.domain = domain;
    if (found.how === 'name') delete patch.name;
    const { error } = await db.from('companies').update(patch).eq('id', found.id);
    if (error) throw error;
    return { id: found.id, how: found.how, note: found.note };
  }
  const { data, error } = await db.from('companies').insert({ ...patch, tenant_id: tenantId, domain }).select('id').single();
  if (error) throw error;
  return { id: data.id, how: 'new' };
}

export async function upsertCompany(db: SupabaseClient, tenantId: string, c: CompanyIn, rules?: Rules): Promise<string> {
  return (await matchCompany(db, tenantId, c, rules ?? (await getIntake(tenantId)).match)).id;
}

/** Hittar personen (e-post → LinkedIn → namn på samma bolag) eller skapar den på bolaget. */
export async function matchContact(db: SupabaseClient, tenantId: string, companyId: string, p: ContactIn, rules: Rules): Promise<{ id: string; how: ContactHow; company_id: string; note?: string }> {
  const found = await findContact(db, tenantId, companyId, p, rules);
  const row: Record<string, unknown> = {};
  for (const k of ['title', 'phone', 'linkedin_url'] as const) if (p[k] !== undefined) row[k] = p[k];
  if (p.email) row.email = p.email.toLowerCase();
  if (found) {
    // Personen flyttas inte automatiskt om den redan finns på ett annat bolag.
    const other = found.company_id !== companyId;
    if (!other && p.full_name && found.how !== 'name') row.full_name = cleanName(p.full_name);
    if (Object.keys(row).length) await db.from('contacts').update(row).eq('id', found.id);
    return { id: found.id, how: found.how, company_id: found.company_id, note: other ? 'The person is registered at another company' : found.note };
  }
  const { data, error } = await db.from('contacts')
    .insert({ ...row, tenant_id: tenantId, company_id: companyId, full_name: cleanName(p.full_name) }).select('id').single();
  if (error) throw error;
  return { id: data.id as string, how: 'new', company_id: companyId };
}

export async function upsertContact(db: SupabaseClient, tenantId: string, companyId: string, p: ContactIn, rules?: Rules) {
  return (await matchContact(db, tenantId, companyId, p, rules ?? (await getIntake(tenantId)).match)).id;
}

/** Bolag för en signal som bara har en person (e-post/LinkedIn): personens bolag, annars e-postdomänen. */
async function companyFromContact(db: SupabaseClient, tenantId: string, n: NormalizedEvent, rules: Rules) {
  const p = n.contact;
  if (p) {
    const hit = await findContact(db, tenantId, null, { email: p.email, linkedin_url: p.linkedin_url }, { ...rules, contact_name: false });
    if (hit) return { id: hit.company_id, how: 'contact' as CompanyHow, note: undefined as string | undefined };
    const d = emailDomain(p.email);
    if (d) {
      const r = await matchCompany(db, tenantId, { name: n.company.domain ? n.company.name : companyNameFromDomain(d), domain: d } as CompanyIn, rules);
      return { ...r, note: r.how === 'new' ? `Company created from the email domain ${d}` : r.note };
    }
  }
  return null;
}

export async function ingestEvent(db: SupabaseClient, tenantId: string, n: NormalizedEvent, settings?: IntakeSettings): Promise<IngestResult> {
  try {
    const intake = settings ?? (await getIntake(tenantId));
    const notes: string[] = [];
    // Personens e-postdomän avgör bolaget när bolaget saknar domän (företagsmejl, inte gmail m.fl.).
    const mailDomain = emailDomain(n.contact?.email);
    if (!n.company_unknown && mailDomain && !n.company?.domain) n = { ...n, company: { ...n.company, domain: mailDomain } };
    const company: { id: string; how: CompanyHow; note?: string } | null = n.company_id
      ? { id: n.company_id, how: 'manual' }
      : n.company_unknown
      ? await companyFromContact(db, tenantId, n, intake.match) : await matchCompany(db, tenantId, n.company, intake.match);
    if (!company) return { status: 'error', error: 'Could not tell which company the signal is about – send a company name/domain, or a person email/LinkedIn URL that playdesc already knows' };
    if (company.note) notes.push(company.note);
    const contact = n.contact ? await matchContact(db, tenantId, company.id, n.contact, intake.match) : null;
    if (contact?.note) notes.push(contact.note);
    const companyId = company.id;
    const contactId = contact?.id ?? null;
    const source = n.event.source ?? n.source;
    const occurred = n.event.occurred_at ? new Date(n.event.occurred_at) : new Date();
    const occurred_at = isNaN(occurred.getTime()) ? new Date().toISOString() : occurred.toISOString();
    const subject = n.about === 'contact' || (n.about !== 'company' && n.event.type === 'leadership_change') ? (contactId ? 'contact' : 'company') : 'company';
    if (n.about === 'contact' && !contactId) notes.push('The signal was marked as about a person, but no person was sent');
    const uncertain = (company.how !== 'domain' && company.how !== 'contact' && company.how !== 'manual') || (contact && contact.how !== 'email' && contact.how !== 'linkedin') || notes.length > 0;
    const review_status = intake.review === 'all' ? 'pending' : intake.review === 'off' ? null : uncertain ? 'pending' : null;
    const row = {
      tenant_id: tenantId,
      company_id: companyId,
      contact_id: contactId,
      source,
      type: n.event.type,
      title: n.event.title,
      summary: n.event.summary ?? null,
      url: n.event.url ?? null,
      occurred_at,
      base_score: baseScore(n.event.type, source),
      relevance: n.event.relevance ?? null,
      dedupe_key: dedupeKey(companyId, { ...n.event, occurred_at }),
      raw: n.raw as object,
      subject,
      details: trimDetails(n.details ?? null),
      match: { company: company.how, contact: contact?.how ?? null, notes } satisfies MatchInfo,
      review_status,
    };
    const { data, error } = await db.from('events').upsert(row, { onConflict: 'tenant_id,dedupe_key', ignoreDuplicates: true }).select('id');
    if (error) throw error;
    if (!data || data.length === 0) return { status: 'duplicate', company_id: companyId };
    return { status: 'created', event_id: data[0].id, company_id: companyId };
  } catch (e: any) {
    return { status: 'error', error: e?.message ?? String(e) };
  }
}

/** Sparar ett företag (och ev. kontakter) utan signal – för webhookar och MCP. */
export async function saveCompany(db: SupabaseClient, tenantId: string, c: CompanyIn, contacts: ContactIn[] = []) {
  const rules = (await getIntake(tenantId)).match;
  const companyId = await upsertCompany(db, tenantId, c, rules);
  const contactIds = [];
  for (const p of contacts.slice(0, 100)) contactIds.push(await upsertContact(db, tenantId, companyId, p, rules));
  return { company_id: companyId, contact_ids: contactIds };
}

/** Hittar kunden som äger API-nyckeln i headern x-api-key (eller Authorization: Bearer). */
export async function tenantFromApiKey(req: Request): Promise<string | null> {
  const given = req.headers.get('x-api-key') ?? req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (!given || given.length < 20) return null;
  const { data } = await createAdminClient().from('tenants').select('id').eq('ingest_key', given).maybeSingle();
  return data?.id ?? null;
}

/**
 * Ser till att ett företag som lagts in manuellt (t.ex. via MCP) syns i Opportunity Desk:
 * saknar företaget aktiva signaler skapas en signal "Added via …". Den visas oavsett signalkänslighet.
 */
export async function ensureOnDesk(db: SupabaseClient, tenantId: string, companyId: string, opts: { via: string; by?: string; contactId?: string | null; contactName?: string | null; contactTitle?: string | null }) {
  const { count } = await db.from('events').select('id', { count: 'exact', head: true })
    .eq('tenant_id', tenantId).eq('company_id', companyId).in('status', ['new', 'seen']);
  if (count) return null;
  const person = opts.contactId && opts.contactName;
  const now = new Date();
  const row = {
    tenant_id: tenantId, company_id: companyId, contact_id: opts.contactId ?? null,
    source: 'ai_research', type: 'research_insight',
    title: person ? `New contact added: ${opts.contactName}${opts.contactTitle ? `, ${opts.contactTitle}` : ''}` : `Company added via ${opts.via}`,
    summary: `Added via ${opts.via}${opts.by ? ` by ${opts.by}` : ''}.`,
    occurred_at: now.toISOString(),
    base_score: baseScore('research_insight', 'ai_research'),
    relevance: 'strong',
    dedupe_key: `added:${opts.via}:${companyId}:${opts.contactId ?? ''}:${now.toISOString().slice(0, 10)}`,
    raw: { via: opts.via, by: opts.by ?? null },
    subject: person ? 'contact' : 'company',
    details: { added_via: opts.via },
    match: { company: 'id', contact: person ? 'id' : null, notes: [] },
    review_status: null,
  };
  const { data } = await db.from('events').upsert(row, { onConflict: 'tenant_id,dedupe_key', ignoreDuplicates: true }).select('id');
  return data?.[0]?.id ?? null;
}
