import { logSignals } from '@/lib/signal-log';
import 'server-only';
import { buildGroups, HEAT_LABEL, heat, isActive, SOURCE_LABELS, STATUS_LABELS, TYPE_LABELS, type DeskCompany, type DeskEvent, type Group } from '../desk';
import { getEmailDefaults, getEmailInstructions } from '../email-settings';
import { CONTEXT_FIELDS, getEmailGuide, getListeningBrief, getTenantContextDoc, listContextFiles } from '../context';
import { logActivityToCrm } from '../crm';
import { ensureOnDesk, ingestEvent, saveCompany } from '../ingest';
import { CompanySchema, ContactSchema, GenericEventSchema, normalizeDomain } from '../normalize';
import { EVENT_TYPES } from '../scoring';
import { createAdminClient } from '../supabase/admin';
import { after } from 'next/server';
import { autoEvaluateFit } from '../auto-fit';
import { CHANNEL_OFF, getIntake, readDetails } from '../intake';
import { nameFromEmail } from '../matching';
import { loadDeskData } from '../desk-data';
import { getSignalSensitivity } from '../icp';
import { passesSensitivity, SENSITIVITY } from '../sensitivity';
import { checkOpenAiModel, getSourcingSettings, SOURCING_GRADES, SOURCING_TYPES, toModelId, usageLast24h } from '../signal-sourcing';
import { getIntegrationWithSecret } from '../integrations';

export type McpCtx = { tenant: { id: string; name: string; slug: string }; email: string; origin: string };

type Tool = {
  name: string; title: string; description: string;
  inputSchema: Record<string, unknown>;
  annotations?: Record<string, boolean>;
  run: (args: any, ctx: McpCtx) => Promise<unknown>;
};

const DAY = 86_400_000;

/** Signaler för signalverktygen, filtrerade på kundens signalkänslighet (aktiva signaler under tröskeln utelämnas). */
async function load(tenantId: string, days = 60) {
  const [{ companies, events }, level] = await Promise.all([loadDeskData(createAdminClient(), tenantId, days), getSignalSensitivity(tenantId)]);
  const byId = new Map(companies.map((c) => [c.id, c]));
  const now = Date.now();
  return { companies, events: events.filter((e) => !isActive(e, now) || passesSensitivity(e, byId.get(e.company_id), level)) };
}

const link = (ctx: McpCtx, companyId: string) => `${ctx.origin}/t/${ctx.tenant.slug}?company=${companyId}`;
const sig = (e: DeskEvent & { contact_id?: string | null }) => ({
  signal_id: e.id, contact_id: e.contact_id ?? null, type: TYPE_LABELS[e.type] ?? e.type, title: e.title, summary: e.summary, date: e.occurred_at.slice(0, 10),
  source: SOURCE_LABELS[e.source] ?? e.source, status: STATUS_LABELS[e.status] ?? 'Active', url: e.url,
});
const companyOut = (g: Group, ctx: McpCtx, all = false) => ({
  company_id: g.c.id, name: g.c.name, domain: g.c.domain, country: (g.c as any).country ?? null, description: (g.c as any).description ?? null,
  fit: g.c.fit_grade ? { grade: g.c.fit_grade, score: g.c.fit_score, summary: g.c.fit_summary, disqualified: Boolean(g.c.fit_disqualified) } : null, owner: g.c.owner_email, industry: g.c.industry, employees: g.c.employees,
  score: Number(g.score.toFixed(1)), heat: HEAT_LABEL[heat(g.score)],
  signals: (all ? g.all : g.active).map(sig),
  contacts: (g.c.contacts ?? []).map((p) => ({
    contact_id: p.id, name: p.full_name, title: p.title, email: p.email, mobile: p.phone, linkedin: p.linkedin_url,
    email_language: p.email_language ?? null, emails_per_sequence: p.email_sequence_steps ?? null,
    signals: g.all.filter((e: any) => e.contact_id === p.id).map((e) => ({ title: e.title, summary: e.summary, date: e.occurred_at.slice(0, 10) })),
  })),
  crm_url: g.c.crm_url ?? null, playdesc_url: link(ctx, g.c.id),
});

async function findCompany(tenantId: string, query: string) {
  const db = createAdminClient();
  const q = String(query ?? '').trim();
  if (!q) return null;
  if (/^[0-9a-f-]{36}$/i.test(q)) {
    const { data } = await db.from('companies').select('id').eq('tenant_id', tenantId).eq('id', q).maybeSingle();
    if (data) return data.id as string;
  }
  const domain = normalizeDomain(q);
  if (domain) {
    const { data } = await db.from('companies').select('id').eq('tenant_id', tenantId).eq('domain', domain).maybeSingle();
    if (data) return data.id as string;
  }
  const { data } = await db.from('companies').select('id').eq('tenant_id', tenantId).ilike('name', `%${q.replace(/[%_]/g, '')}%`).limit(1).maybeSingle();
  return (data?.id as string) ?? null;
}

async function companyDetails(ctx: McpCtx, companyId: string) {
  const db = createAdminClient();
  const [{ data: c }, { data: evs }] = await Promise.all([
    db.from('companies').select('id, name, domain, country, description, owner_email, industry, employees, icp_fit, fit_grade, fit_score, fit_summary, fit_disqualified, crm_id, crm_url, contacts(id, full_name, title, email, phone, linkedin_url, email_language, email_sequence_steps)')
      .eq('tenant_id', ctx.tenant.id).eq('id', companyId).maybeSingle(),
    db.from('events').select('id, company_id, contact_id, source, type, title, summary, url, occurred_at, base_score, status, snoozed_until, handled_at')
      .eq('tenant_id', ctx.tenant.id).eq('company_id', companyId).order('occurred_at', { ascending: false }).limit(200),
  ]);
  if (!c) return null;
  const [g] = buildGroups([c as unknown as DeskCompany], (evs ?? []) as unknown as DeskEvent[], Date.now());
  return g ? companyOut(g, ctx, true) : { company_id: c.id, name: c.name, domain: c.domain, owner: c.owner_email, signals: [], contacts: c.contacts, playdesc_url: link(ctx, c.id) };
}

const STATUS_IN = ['handled', 'emailed', 'called', 'snoozed', 'dismissed', 'new'] as const;

export const TOOLS: Tool[] = [
  {
    name: 'get_listening_brief', title: 'What to listen for',
    description: "The customer's own Markdown description of which signals to look for: strong and weak buying signals, target companies and roles, and what to ignore. Read this before researching companies or deciding whether an event is worth adding as a signal.",
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
    async run(_, ctx) {
      const [b, level] = await Promise.all([getListeningBrief(ctx.tenant.id), getSignalSensitivity(ctx.tenant.id)]);
      const signal_sensitivity = { level, label: SENSITIVITY[level].label, instruction: SENSITIVITY[level].guidance };
      return b.content
        ? { customer: ctx.tenant.name, what_to_listen_for: b.content, signal_sensitivity, file: b.name, updated_at: b.updated_at }
        : { customer: ctx.tenant.name, what_to_listen_for: null, signal_sensitivity, note: `Not written yet. Add it at ${ctx.origin}/t/${ctx.tenant.slug}/context` };
    },
  },
  {
    name: 'get_context', title: 'Customer context',
    description: 'Email defaults (language, emails per sequence) and background about the seller: what the company does, offering, ideal customer profile, buyer personas, signals that matter, proof points, tone of voice and uploaded Markdown documents. Read this before drafting outreach or judging fit.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
    async run(_, ctx) {
      const [doc, files, listening, emailDefaults, instructions, emailGuide] = await Promise.all([getTenantContextDoc(ctx.tenant.id), listContextFiles(ctx.tenant.id), getListeningBrief(ctx.tenant.id), getEmailDefaults(ctx.tenant.id), getEmailInstructions(ctx.tenant.id), getEmailGuide(ctx.tenant.id)]);
      const context = Object.fromEntries(CONTEXT_FIELDS.filter((f) => doc.fields[f.key]?.trim()).map((f) => [f.label, doc.fields[f.key]]));
      let budget = 100_000;
      const documents = files.map((f) => { const content = f.content.slice(0, Math.max(0, budget)); budget -= content.length; return { name: f.name, content, truncated: content.length < f.content.length }; });
      return { customer: ctx.tenant.name, email_defaults: { language: emailDefaults.language, emails_per_sequence: emailDefaults.steps, days_between_emails: emailDefaults.daysBetween, email_instructions: emailGuide.content || null, writing_instructions: instructions.map((i) => i.instruction) }, what_to_listen_for: listening.content || null, context, documents, updated_at: doc.updated_at, note: Object.keys(context).length || files.length || listening.content ? undefined : `No context filled in yet. Add it at ${ctx.origin}/t/${ctx.tenant.slug}/context` };
    },
  },
  {
    name: 'list_companies', title: 'Company register (all companies)',
    description: 'COMPANY REGISTER – lists ALL companies stored in playdesc (synced from the CRM, imported via webhooks or saved via MCP), whether or not they have any signals. This is the watchlist to research for NEW signals: use it when asked which companies to monitor, check, research or look for signals on. It returns NO signals and says nothing about existing signals – never use signal tools (get_summary, get_hot_opportunities, list_signals) to answer "which companies should we check". Filter by ICP fit grade/score, country, industry, reference customers or name; disqualified companies are excluded unless include_disqualified is true. Paginate with offset.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Part of the company name or domain' },
        country: { type: 'string', description: 'Country, e.g. Sweden' },
        industry: { type: 'string', description: 'Part of the industry name' },
        fit_grades: { type: 'array', items: { type: 'string', enum: ['A', 'B', 'C', 'D'] }, description: 'Only these ICP fit grades, e.g. ["A","B"]' },
        min_fit_score: { type: 'integer', minimum: 0, maximum: 100, description: 'Minimum ICP fit score (0–100)' },
        only_unrated: { type: 'boolean', description: 'Only companies whose ICP fit has not been evaluated yet' },
        references_only: { type: 'boolean', description: 'Only reference customers (examples of the ideal customer)' },
        in_signal_sourcing: { type: 'boolean', description: 'true = only companies in the Signal Sourcing audience, false = only companies not in it' },
        hyperfocus_only: { type: 'boolean', description: 'Only companies in hyperfocus – the key accounts the user follows more closely than others' },
        include_disqualified: { type: 'boolean', default: false, description: 'Include companies marked as disqualified' },
        sort: { type: 'string', enum: ['fit', 'name', 'recently_added'], default: 'fit' },
        limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
        offset: { type: 'integer', minimum: 0, default: 0 },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
    async run(a, ctx) {
      const db = createAdminClient();
      const limit = Math.min(Number(a.limit) || 50, 200), offset = Math.max(Number(a.offset) || 0, 0);
      let q = db.from('companies')
        .select('id, name, domain, country, industry, employees, description, fit_grade, fit_score, fit_summary, fit_disqualified, is_reference, in_sourcing, hyperfocus_at, crm_url, contacts(count)', { count: 'exact' })
        .eq('tenant_id', ctx.tenant.id);
      const clean = (v: unknown) => String(v ?? '').replace(/[%_,()]/g, '').trim();
      if (clean(a.query)) q = q.or(`name.ilike.%${clean(a.query)}%,domain.ilike.%${clean(a.query)}%`);
      if (clean(a.country)) q = q.ilike('country', `%${clean(a.country)}%`);
      if (clean(a.industry)) q = q.ilike('industry', `%${clean(a.industry)}%`);
      if (Array.isArray(a.fit_grades) && a.fit_grades.length) q = q.in('fit_grade', a.fit_grades.filter((g: string) => ['A', 'B', 'C', 'D'].includes(g)));
      if (a.min_fit_score != null) q = q.gte('fit_score', Number(a.min_fit_score));
      if (a.only_unrated) q = q.is('fit_score', null);
      if (a.references_only) q = q.eq('is_reference', true);
      if (typeof a.in_signal_sourcing === 'boolean') q = q.eq('in_sourcing', a.in_signal_sourcing);
      if (a.hyperfocus_only) q = q.not('hyperfocus_at', 'is', null);
      if (!a.include_disqualified) q = q.eq('fit_disqualified', false);
      q = a.sort === 'name' ? q.order('name') : a.sort === 'recently_added' ? q.order('created_at', { ascending: false })
        : q.order('fit_score', { ascending: false, nullsFirst: false }).order('name');
      const { data, count, error } = await q.range(offset, offset + limit - 1);
      if (error) return { error: error.message };
      return {
        note: 'Company register – all stored companies, independent of signals. No signal data is included here.',
        total_matching: count ?? null, offset, returned: data?.length ?? 0,
        next_offset: count != null && offset + limit < count ? offset + limit : null,
        companies: (data ?? []).map((c: any) => ({
          company_id: c.id, name: c.name, domain: c.domain, country: c.country, industry: c.industry, employees: c.employees,
          description: c.description ? String(c.description).slice(0, 300) : null,
          icp_fit: c.fit_grade ? { grade: c.fit_grade, score: c.fit_score, summary: c.fit_summary } : null,
          reference_customer: Boolean(c.is_reference), disqualified: Boolean(c.fit_disqualified), in_signal_sourcing: Boolean(c.in_sourcing), hyperfocus: Boolean(c.hyperfocus_at),
          contacts: c.contacts?.[0]?.count ?? 0, crm_url: c.crm_url ?? null,
          playdesc_url: `${ctx.origin}/t/${ctx.tenant.slug}/companies/${c.id}`,
        })),
      };
    },
  },
  {
    name: 'get_summary', title: 'Summary',
    description: 'SIGNALS ONLY – overview of the signals already logged in the Opportunity Desk: companies with active signals, hot companies, new signals in the last 7 days, breakdown by signal type and by owner.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
    async run(_, ctx) {
      const now = Date.now();
      const { companies, events } = await load(ctx.tenant.id);
      const groups = buildGroups(companies, events, now).filter((g) => g.active.length);
      const byType: Record<string, number> = {}, byOwner: Record<string, number> = {};
      for (const g of groups) {
        byOwner[g.c.owner_email ?? 'No owner'] = (byOwner[g.c.owner_email ?? 'No owner'] ?? 0) + 1;
        for (const e of g.active) byType[TYPE_LABELS[e.type] ?? e.type] = (byType[TYPE_LABELS[e.type] ?? e.type] ?? 0) + 1;
      }
      return {
        customer: ctx.tenant.name,
        companies_with_active_signals: groups.length,
        hot_companies: groups.filter((g) => g.score >= 12).length,
        new_signals_last_7_days: events.filter((e) => now - new Date(e.occurred_at).getTime() < 7 * DAY).length,
        handled_last_7_days: events.filter((e) => e.handled_at && now - new Date(e.handled_at).getTime() < 7 * DAY).length,
        active_signals_by_type: byType, companies_by_owner: byOwner,
        top_5: groups.sort((a, b) => b.score - a.score).slice(0, 5).map((g) => ({ name: g.c.name, score: Number(g.score.toFixed(1)), heat: HEAT_LABEL[heat(g.score)], latest: g.active[0]?.title })),
      };
    },
  },
  {
    name: 'get_hot_opportunities', title: 'Top opportunities',
    description: 'SIGNALS ONLY – companies that already have logged signals, with the strongest reason to reach out right now, sorted by signal score (strength × recency × number of distinct signals). Returns signals, contacts and links. Not the company register: for which companies to research or monitor, use list_companies.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 10, description: 'Number of companies' },
        owner_email: { type: 'string', description: 'Only companies owned by this sales rep (email)' },
        min_score: { type: 'number', description: 'Minimum score, e.g. 12 for hot companies only' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
    async run(a, ctx) {
      const { companies, events } = await load(ctx.tenant.id);
      let groups = buildGroups(companies, events, Date.now()).filter((g) => g.active.length);
      if (a.owner_email) groups = groups.filter((g) => g.c.owner_email === String(a.owner_email).toLowerCase());
      if (a.min_score) groups = groups.filter((g) => g.score >= Number(a.min_score));
      return { opportunities: groups.sort((x, y) => y.score - x.score).slice(0, Math.min(Number(a.limit) || 10, 50)).map((g) => companyOut(g, ctx)) };
    },
  },
  {
    name: 'list_signals', title: 'List signals',
    description: 'SIGNALS ONLY – lists signals (events) already logged at companies, newest first. Can be filtered by number of days, signal type, status and owner.',
    inputSchema: {
      type: 'object',
      properties: {
        days: { type: 'integer', minimum: 1, maximum: 60, default: 14 },
        type: { type: 'string', enum: [...EVENT_TYPES], description: 'Signal type' },
        status: { type: 'string', enum: ['active', 'handled', 'all'], default: 'active' },
        owner_email: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
    async run(a, ctx) {
      const now = Date.now();
      const { companies, events } = await load(ctx.tenant.id, Number(a.days) || 14);
      const byId = new Map(companies.map((c) => [c.id, c]));
      const status = a.status ?? 'active';
      const rows = events.filter((e) => {
        const c = byId.get(e.company_id);
        if (!c) return false;
        if (a.type && e.type !== a.type) return false;
        if (a.owner_email && c.owner_email !== String(a.owner_email).toLowerCase()) return false;
        if (status === 'active' && !isActive(e, now)) return false;
        if (status === 'handled' && isActive(e, now)) return false;
        return true;
      }).slice(0, Math.min(Number(a.limit) || 50, 200));
      return { signals: rows.map((e) => ({ ...sig(e), company: byId.get(e.company_id)!.name, company_id: e.company_id, owner: byId.get(e.company_id)!.owner_email })) };
    },
  },
  {
    name: 'set_signal_sourcing', title: 'Add/remove companies in Signal Sourcing',
    description: 'Turns Signal Sourcing on or off for one or more companies, i.e. adds them to or removes them from the Signal Sourcing audience. Companies in the audience are searched automatically on the web for new signals every hour (within the daily company and OpenAI token limits set on the Signal Sourcing page). Identify companies by company_id, domain or name. Set create_missing to true to create companies that are not in playdesc yet (only when adding).',
    inputSchema: {
      type: 'object',
      properties: {
        companies: { type: 'array', minItems: 1, maxItems: 200, items: { type: 'string' }, description: 'Company names, domains or company_ids' },
        in_signal_sourcing: { type: 'boolean', description: 'true = add to Signal Sourcing, false = remove' },
        create_missing: { type: 'boolean', default: false, description: 'Create companies that do not exist yet (only when adding)' },
      },
      required: ['companies', 'in_signal_sourcing'], additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    async run(a, ctx) {
      if (!Array.isArray(a.companies) || !a.companies.length) return { error: 'Give at least one company.' };
      if (typeof a.in_signal_sourcing !== 'boolean') return { error: 'in_signal_sourcing must be true or false.' };
      const db = createAdminClient();
      const updated: { company_id: string; name: string }[] = [];
      const created: string[] = [];
      const not_found: string[] = [];
      for (const raw of (a.companies as unknown[]).slice(0, 200)) {
        const q = String(raw ?? '').trim();
        if (!q) continue;
        let id = await findCompany(ctx.tenant.id, q);
        if (!id && a.in_signal_sourcing && a.create_missing) {
          const domain = !/\s/.test(q) && /\.[a-z]{2,}(\/|$)/i.test(q) ? normalizeDomain(q) : null;
          const c = CompanySchema.safeParse({ name: domain ? domain.split('.')[0] : q, domain: domain ?? undefined });
          if (c.success) { id = (await saveCompany(db, ctx.tenant.id, c.data, [])).company_id; created.push(q); }
        }
        if (!id) { not_found.push(q); continue; }
        const { data } = await db.from('companies').update(a.in_signal_sourcing ? { in_sourcing: true, unfollowed_at: null, unfollowed_by: null } : { in_sourcing: false }).eq('tenant_id', ctx.tenant.id).eq('id', id).select('id, name').maybeSingle();
        if (data) updated.push({ company_id: data.id, name: data.name });
      }
      const settings = await getSourcingSettings(ctx.tenant.id);
      const notes: string[] = [];
      if (a.in_signal_sourcing && !settings.enabled) notes.push('Signal Sourcing is turned off for this workspace – an admin turns it on at the Signal Sourcing page.');
      if (a.in_signal_sourcing && settings.target !== 'audience') notes.push(`The flow currently searches ${settings.target === 'fit' ? `companies with ICP grade ${settings.fit_grades.join('/')}` : 'all companies'}, not the audience – change "Which companies to search" on the Signal Sourcing page to use the audience.`);
      return {
        ok: true, in_signal_sourcing: a.in_signal_sourcing, updated, created, not_found,
        notes: notes.length ? notes : undefined, settings_url: `${ctx.origin}/t/${ctx.tenant.slug}/signal-sourcing`,
      };
    },
  },
  {
    name: 'get_signal_sourcing', title: 'Signal Sourcing status and audience',
    description: 'Shows the Signal Sourcing setup: whether the automatic flow is on, which companies it searches, signal types, daily limits (companies and OpenAI tokens) and usage in the last 24 hours, plus the companies in the Signal Sourcing audience (paginate with offset).',
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'integer', minimum: 1, maximum: 200, default: 100 }, offset: { type: 'integer', minimum: 0, default: 0 } },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
    async run(a, ctx) {
      const limit = Math.min(Number(a.limit) || 100, 200), offset = Math.max(Number(a.offset) || 0, 0);
      const [s, usage, { data, count }] = await Promise.all([
        getSourcingSettings(ctx.tenant.id), usageLast24h(ctx.tenant.id),
        createAdminClient().from('companies').select('id, name, domain, fit_grade, sourced_at', { count: 'exact' })
          .eq('tenant_id', ctx.tenant.id).eq('in_sourcing', true).order('name').range(offset, offset + limit - 1),
      ]);
      return {
        enabled: s.enabled,
        searches: s.target === 'audience' ? 'companies in the Signal Sourcing audience' : s.target === 'fit' ? `companies with ICP grade ${s.fit_grades.join('/')}` : 'all companies',
        signal_types: s.signal_types.map((t) => TYPE_LABELS[t] ?? t), look_back_days: s.lookback_days, recheck_after_days: s.recheck_days,
        limits: { companies_per_day: s.companies_per_day, max_openai_tokens_per_day: s.max_tokens_per_day },
        last_24h: usage,
        audience: {
          total: count ?? 0, offset, next_offset: count != null && offset + limit < count ? offset + limit : null,
          companies: (data ?? []).map((c: any) => ({ company_id: c.id, name: c.name, domain: c.domain, icp_grade: c.fit_grade, last_searched: c.sourced_at ? String(c.sourced_at).slice(0, 10) : null })),
        },
        settings_url: `${ctx.origin}/t/${ctx.tenant.slug}/signal-sourcing`,
      };
    },
  },
  {
    name: 'configure_signal_sourcing', title: 'Turn Signal Sourcing on/off and change its settings',
    description: 'Changes the Signal Sourcing flow for the workspace (admins only): turn the automatic web search on or off, choose which companies it searches (the audience, companies with certain ICP grades, or all companies), signal types, look-back and re-check days, daily limits and extra instructions. Only the fields you give are changed. To add or remove individual companies use set_signal_sourcing; to see the current setup use get_signal_sourcing.',
    inputSchema: {
      type: 'object',
      properties: {
        enabled: { type: 'boolean', description: 'true = turn the automatic flow on, false = turn it off' },
        target: { type: 'string', enum: ['audience', 'fit', 'all'], description: 'Which companies to search: audience = companies added to Signal Sourcing, fit = companies with the ICP grades in fit_grades, all = all companies' },
        fit_grades: { type: 'array', items: { type: 'string', enum: [...SOURCING_GRADES] }, description: 'ICP grades to search when target is fit' },
        signal_types: { type: 'array', minItems: 1, items: { type: 'string', enum: SOURCING_TYPES }, description: 'Signal types to look for' },
        lookback_days: { type: 'integer', minimum: 1, maximum: 365, description: 'How far back news may be' },
        recheck_days: { type: 'integer', minimum: 1, maximum: 365, description: 'Days before the same company is searched again' },
        companies_per_day: { type: 'integer', minimum: 1, maximum: 1000, description: 'Max companies searched per day' },
        max_tokens_per_day: { type: 'integer', minimum: 1000, maximum: 50000000, description: 'Max OpenAI tokens per day' },
        instructions: { type: 'string', maxLength: 3000, description: 'Extra instructions for the search (replaces the current text; empty string clears it)' },
        model: { type: 'string', description: 'OpenAI model ID (empty string = default model)' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    async run(a, ctx) {
      const db = createAdminClient();
      const [{ data: m }, { data: pa }] = await Promise.all([
        db.from('memberships').select('role').eq('tenant_id', ctx.tenant.id).eq('email', ctx.email).maybeSingle(),
        db.from('platform_admins').select('email').eq('email', ctx.email).maybeSingle(),
      ]);
      if (m?.role !== 'superadmin' && !pa) return { error: 'Only admins can change Signal Sourcing. Ask an admin in your workspace.' };
      const cur = await getSourcingSettings(ctx.tenant.id);
      const clamp = (v: unknown, min: number, max: number, def: number) => {
        if (v === undefined || v === null) return def;
        const n = Math.round(Number(v));
        return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
      };
      const changed: string[] = [];
      const notes: string[] = [];
      const row: Record<string, unknown> = {
        tenant_id: ctx.tenant.id, enabled: cur.enabled, target: cur.target, fit_grades: cur.fit_grades, company_list: '', company_ids: cur.company_ids,
        signal_types: cur.signal_types, instructions: cur.instructions, lookback_days: cur.lookback_days, recheck_days: cur.recheck_days,
        companies_per_day: cur.companies_per_day, max_tokens_per_day: cur.max_tokens_per_day, model: cur.model || null,
      };
      if (typeof a.enabled === 'boolean') { row.enabled = a.enabled; changed.push('enabled'); }
      if (a.target !== undefined) {
        if (!['audience', 'fit', 'all'].includes(a.target)) return { error: 'target must be audience, fit or all.' };
        row.target = a.target; changed.push('target');
      }
      if (a.fit_grades !== undefined) {
        const g = (Array.isArray(a.fit_grades) ? a.fit_grades : []).map((x: unknown) => String(x).toUpperCase()).filter((x: string) => (SOURCING_GRADES as readonly string[]).includes(x));
        if (!g.length) return { error: `fit_grades must contain at least one of ${SOURCING_GRADES.join(', ')}.` };
        row.fit_grades = [...new Set(g)]; changed.push('fit_grades');
      }
      if (a.signal_types !== undefined) {
        const t = (Array.isArray(a.signal_types) ? a.signal_types : []).map(String).filter((x: string) => (SOURCING_TYPES as string[]).includes(x));
        if (!t.length) return { error: `signal_types must contain at least one of ${SOURCING_TYPES.join(', ')}.` };
        row.signal_types = [...new Set(t)]; changed.push('signal_types');
      }
      for (const [k, min, max] of [['lookback_days', 1, 365], ['recheck_days', 1, 365], ['companies_per_day', 1, 1000], ['max_tokens_per_day', 1000, 50_000_000]] as const) {
        if (a[k] !== undefined) { row[k] = clamp(a[k], min, max, row[k] as number); changed.push(k); }
      }
      if (a.instructions !== undefined) { row.instructions = String(a.instructions ?? '').slice(0, 3000); changed.push('instructions'); }
      if (a.model !== undefined) {
        const typed = String(a.model ?? '').trim();
        let model: string | null = toModelId(typed) || null;
        if (model) {
          const intg = await getIntegrationWithSecret(ctx.tenant.id, { provider: 'openai' });
          const check = intg ? await checkOpenAiModel(intg.secret, model) : { ok: null, suggestions: [] as string[] };
          if (check.ok === false) return { error: `“${typed}” is not a model ID on the OpenAI account.${check.suggestions.length ? ` Model IDs you can use: ${check.suggestions.join(', ')}.` : ''}` };
        }
        row.model = model; changed.push('model');
      }
      if (!changed.length) return { error: 'Nothing to change. Give at least one setting, e.g. enabled: true.' };
      row.updated_by = ctx.email;
      row.updated_at = new Date().toISOString();
      const { error } = await db.from('signal_sourcing').upsert(row, { onConflict: 'tenant_id' });
      if (error) return { error: error.message };
      if (row.enabled) {
        const [openai, claude] = await Promise.all([getIntegrationWithSecret(ctx.tenant.id, { provider: 'openai' }), getIntegrationWithSecret(ctx.tenant.id, { provider: 'anthropic' })]);
        if (!openai && !claude) notes.push('No AI connection – the flow cannot search until ChatGPT (OpenAI) or Claude (Anthropic) is connected under Settings → Integrations.');
        if (row.target === 'audience') {
          const { count } = await db.from('companies').select('id', { count: 'exact', head: true }).eq('tenant_id', ctx.tenant.id).eq('in_sourcing', true);
          if (!count) notes.push('The audience is empty – add companies with set_signal_sourcing.');
        }
      }
      const s = await getSourcingSettings(ctx.tenant.id);
      return {
        ok: true, changed,
        settings: {
          enabled: s.enabled,
          searches: s.target === 'audience' ? 'companies in the Signal Sourcing audience' : s.target === 'fit' ? `companies with ICP grade ${s.fit_grades.join('/')}` : 'all companies',
          signal_types: s.signal_types.map((t) => TYPE_LABELS[t] ?? t), look_back_days: s.lookback_days, recheck_after_days: s.recheck_days,
          limits: { companies_per_day: s.companies_per_day, max_openai_tokens_per_day: s.max_tokens_per_day },
          instructions: s.instructions || null, model: s.model || 'default',
        },
        notes: notes.length ? notes : undefined, settings_url: `${ctx.origin}/t/${ctx.tenant.slug}/signal-sourcing`,
      };
    },
  },
  {
    name: 'get_company', title: 'Company details',
    description: 'One company from the register (any company, with or without signals): ICP fit, all signals (including handled), contacts, owner and CRM link. Look up by name, domain or company_id.',
    inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'Company name, domain or company_id' } }, required: ['query'], additionalProperties: false },
    annotations: { readOnlyHint: true },
    async run(a, ctx) {
      const id = await findCompany(ctx.tenant.id, a.query);
      if (!id) return { error: `No company matches "${a.query}".` };
      return companyDetails(ctx, id);
    },
  },
  {
    name: 'search', title: 'Search',
    description: 'Free-text search across company names/domains and logged signal text. Returns hits with ids for fetch. To list or filter the company register (e.g. which companies to research), use list_companies instead.',
    inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false },
    annotations: { readOnlyHint: true },
    async run(a, ctx) {
      const q = String(a.query ?? '').toLowerCase().trim();
      const { companies, events } = await load(ctx.tenant.id);
      const groups = buildGroups(companies, events, Date.now());
      const inGroups = new Set(groups.map((g) => g.c.id));
      const hits = groups.filter((g) => !q || (g.c.name + ' ' + (g.c.domain ?? '') + ' ' + g.all.map((e) => e.title + ' ' + (e.summary ?? '')).join(' ')).toLowerCase().includes(q))
        .sort((x, y) => y.score - x.score).slice(0, 20)
        .map((g) => ({ id: g.c.id, title: `${g.c.name} – ${g.active[0]?.title ?? g.all[0]?.title ?? ''}`, url: link(ctx, g.c.id) }));
      if (hits.length < 20 && q) {
        // Bolag utan signaler finns bara i registret – sök där också.
        const s = q.replace(/[%_,()]/g, '');
        const { data: more } = await createAdminClient().from('companies').select('id, name')
          .eq('tenant_id', ctx.tenant.id).or(`name.ilike.%${s}%,domain.ilike.%${s}%`).limit(40);
        for (const c of more ?? []) {
          if (hits.length >= 20) break;
          if (!inGroups.has(c.id)) hits.push({ id: c.id, title: c.name, url: link(ctx, c.id) });
        }
      }
      return { results: hits };
    },
  },
  {
    name: 'fetch', title: 'Fetch',
    description: 'Fetches a company with all signals and contacts by id from search.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false },
    annotations: { readOnlyHint: true },
    async run(a, ctx) {
      const id = String(a.id ?? '');
      if (!/^[0-9a-f-]{36}$/i.test(id)) return { error: 'Invalid id.' };
      const d: any = await companyDetails(ctx, id);
      if (!d) return { error: 'Not found.' };
      return { id: d.company_id, title: d.name, text: JSON.stringify(d, null, 2), url: d.playdesc_url, metadata: { score: d.score, owner: d.owner } };
    },
  },
  {
    name: 'update_signal_status', title: 'Update signal',
    description: 'Marks a signal as emailed, called, snoozed (7 days), dismissed or restored. Emailed and called are also logged in the CRM if one is connected.',
    inputSchema: {
      type: 'object',
      properties: { signal_id: { type: 'string' }, status: { type: 'string', enum: [...STATUS_IN] } },
      required: ['signal_id', 'status'], additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
    async run(a, ctx) {
      if (!(STATUS_IN as readonly string[]).includes(a.status)) return { error: 'Invalid status.' };
      if (!/^[0-9a-f-]{36}$/i.test(String(a.signal_id ?? ''))) return { error: 'Invalid signal_id.' };
      const db = createAdminClient();
      const now = new Date();
      const { data, error } = await db.from('events').update({
        status: a.status, handled_at: a.status === 'new' ? null : now.toISOString(),
        snoozed_until: a.status === 'snoozed' ? new Date(now.getTime() + 7 * DAY).toISOString() : null,
      }).eq('tenant_id', ctx.tenant.id).eq('id', a.signal_id).select('id, title').maybeSingle();
      if (error || !data) return { error: 'Signal not found.' };
      let crm = 'no CRM connected';
      if (a.status === 'emailed' || a.status === 'called') {
        try { crm = (await logActivityToCrm(ctx.tenant.id, a.signal_id, a.status, ctx.email)).logged ? 'logged in CRM' : crm; }
        catch (e: any) { crm = 'could not log in CRM: ' + String(e?.message ?? e).slice(0, 120); }
      }
      await db.from('event_actions').insert({ tenant_id: ctx.tenant.id, event_id: a.signal_id, user_email: ctx.email, action: a.status, crm_logged: crm === 'logged in CRM' });
      return { ok: true, signal: data.title, status: STATUS_LABELS[a.status] ?? 'Active', crm };
    },
  },
  {
    name: 'save_company', title: 'Save company',
    description: 'Creates or updates a company (matched on domain, else name) with country and description, and optionally its contacts (matched on email, LinkedIn URL or name). The company is shown in the Opportunity Desk (a “Company added via MCP” entry is created if it has no active signals). If you found an event (news, funding, hiring, leadership change, acquisition, expansion, plans etc.), ALWAYS also call add_signal for it. Never put event details only in the description.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' }, domain: { type: 'string' }, country: { type: 'string' }, description: { type: 'string' },
        industry: { type: 'string' }, employees: { type: 'integer' }, linkedin_url: { type: 'string' }, owner_email: { type: 'string' },
        contacts: {
          type: 'array', maxItems: 100,
          items: {
            type: 'object',
            properties: { full_name: { type: 'string' }, title: { type: 'string' }, email: { type: 'string' }, mobile: { type: 'string' }, linkedin_url: { type: 'string' } },
            required: ['full_name'], additionalProperties: false,
          },
        },
      },
      required: ['name'], additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
    async run(a, ctx) {
      const { contacts, ...company } = a ?? {};
      const c = CompanySchema.safeParse(company);
      if (!c.success) return { error: 'Invalid company: ' + c.error.issues.map((i) => i.path.join('.')).join(', ') };
      const people = [];
      for (const p of (contacts ?? []) as any[]) {
        const r = ContactSchema.safeParse({ full_name: p.full_name, title: p.title, email: p.email, phone: p.mobile, linkedin_url: p.linkedin_url });
        if (!r.success) return { error: `Invalid contact ${p?.full_name ?? ''}` };
        people.push(r.data);
      }
      try {
        const db = createAdminClient();
        const res = await saveCompany(db, ctx.tenant.id, c.data, people);
        await ensureOnDesk(db, ctx.tenant.id, res.company_id, { via: 'MCP', by: ctx.email });
        after(() => autoEvaluateFit(ctx.tenant.id, [res.company_id]).then(() => undefined));
        return { ok: true, ...res, playdesc_url: `${ctx.origin}/t/${ctx.tenant.slug}/companies/${res.company_id}` };
      } catch (e: any) { return { error: e?.message ?? String(e) }; }
    },
  },
  {
    name: 'save_contact', title: 'Save contact',
    description: 'Creates or updates a contact linked to a company (the company is created if it does not exist). Fields: name, title, email, mobile, LinkedIn URL. The company is shown in the Opportunity Desk (a “New contact added” entry is created if it has no active signals). If the person is part of an event (new role, appointment, leaving etc.), ALSO call add_signal with contact_name so it shows in the Opportunity Desk. Keep the title to the job title only.',
    inputSchema: {
      type: 'object',
      properties: {
        company: { type: 'string', description: 'Company name' }, domain: { type: 'string', description: 'Company domain' },
        full_name: { type: 'string' }, title: { type: 'string' }, email: { type: 'string' }, mobile: { type: 'string' }, linkedin_url: { type: 'string' },
      },
      required: ['company', 'full_name'], additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
    async run(a, ctx) {
      const c = CompanySchema.safeParse({ name: a.company, domain: a.domain });
      const p = ContactSchema.safeParse({ full_name: a.full_name, title: a.title, email: a.email, phone: a.mobile, linkedin_url: a.linkedin_url });
      if (!c.success || !p.success) return { error: 'company and full_name are required.' };
      try {
        const db = createAdminClient();
        const res = await saveCompany(db, ctx.tenant.id, c.data, [p.data]);
        await ensureOnDesk(db, ctx.tenant.id, res.company_id, { via: 'MCP', by: ctx.email, contactId: res.contact_ids[0], contactName: p.data.full_name, contactTitle: p.data.title ?? null });
        after(() => autoEvaluateFit(ctx.tenant.id, [res.company_id]).then(() => undefined));
        return { ok: true, company_id: res.company_id, contact_id: res.contact_ids[0] };
      } catch (e: any) { return { error: e?.message ?? String(e) }; }
    },
  },
  {
    name: 'add_signal', title: 'Add signal',
    description: 'Logs a new signal (event) in playdesc. Set about = "company" when the signal concerns the company, or "contact" when it concerns a specific person (then include the contact fields). The company is matched on domain, then exact name, and created if it does not exist; the person is matched on email, LinkedIn URL or name at the same company. For a person-only signal you may omit company if contact_email or contact_linkedin_url is given. Put long or structured information in details (an object) – it is shown formatted.',
    inputSchema: {
      type: 'object',
      properties: {
        company: { type: 'string' }, domain: { type: 'string' },
        about: { type: 'string', enum: ['company', 'contact'], description: 'Who the signal is about' },
        details: { type: 'object', description: 'Optional structured information about the signal (key → value, lists allowed)', additionalProperties: true },
        type: { type: 'string', enum: [...EVENT_TYPES] }, title: { type: 'string' }, summary: { type: 'string' },
        url: { type: 'string' }, date: { type: 'string', description: 'YYYY-MM-DD' },
        country: { type: 'string', description: 'Company country' }, company_description: { type: 'string', description: 'What the company does' },
        contact_name: { type: 'string', description: 'Set when the signal is about a specific person' }, contact_title: { type: 'string' },
        contact_email: { type: 'string' }, contact_mobile: { type: 'string' }, contact_linkedin_url: { type: 'string' }, owner_email: { type: 'string' },
        relevance: { type: 'string', enum: ['strong', 'medium', 'weak'], description: 'How well this event matches "What to listen for" (get_listening_brief): strong = clearly one of the strong signals, weak = indirect or uncertain. Combined with signal type and ICP fit to decide if the signal passes the customer\'s sensitivity setting.' },
      },
      required: ['type', 'title'], additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
    async run(a, ctx) {
      const intake = await getIntake(ctx.tenant.id);
      if (!intake.channels.mcp) {
        await logSignals(ctx.tenant.id, [{ channel: 'mcp', channel_ref: ctx.email, status: 'rejected', company_name: a.company ?? null, title: a.title ?? null, error: CHANNEL_OFF, payload: a }]);
        return { error: CHANNEL_OFF };
      }
      const companyUnknown = !a.company && !a.domain && Boolean(a.contact_email || a.contact_linkedin_url);
      const parsed = GenericEventSchema.safeParse({
        company: { name: a.company || a.domain || (companyUnknown ? '(unknown)' : ''), domain: a.domain, owner_email: a.owner_email, country: a.country, description: a.company_description },
        contact: a.contact_name || a.contact_email || a.contact_linkedin_url ? { full_name: a.contact_name || nameFromEmail(a.contact_email) || a.contact_email || a.contact_linkedin_url, title: a.contact_title, email: a.contact_email, phone: a.contact_mobile, linkedin_url: a.contact_linkedin_url } : undefined,
        event: { type: a.type, title: a.title, summary: a.summary, url: a.url, occurred_at: a.date, relevance: a.relevance },
      });
      if (!parsed.success) {
        const err = 'Invalid fields: ' + parsed.error.issues.map((i) => i.path.join('.')).join(', ');
        await logSignals(ctx.tenant.id, [{ channel: 'mcp', channel_ref: ctx.email, status: 'rejected', company_name: a.company ?? null, title: a.title ?? null, error: err, payload: a }]);
        return { error: err };
      }
      const about = a.about === 'contact' || a.about === 'company' ? a.about : 'auto';
      const res = await ingestEvent(createAdminClient(), ctx.tenant.id, { ...parsed.data, source: 'ai_research', raw: { via: 'mcp', by: ctx.email }, about, details: readDetails(a), company_unknown: companyUnknown || undefined }, intake);
      await logSignals(ctx.tenant.id, [{ channel: 'mcp', channel_ref: ctx.email, status: res.status, event_id: res.event_id, company_id: res.company_id, company_name: parsed.data.company.name, title: parsed.data.event.title, error: res.error, payload: a }]);
      if (res.status === 'error') return { error: res.error };
      if (res.status === 'created' && res.company_id) after(() => autoEvaluateFit(ctx.tenant.id, [res.company_id!]).then(() => undefined));
      return { ok: true, result: res.status === 'created' ? 'Signal saved' : 'Signal already existed', company_id: res.company_id, playdesc_url: res.company_id ? link(ctx, res.company_id) : null };
    },
  },
];
