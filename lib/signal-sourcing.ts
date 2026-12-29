import 'server-only';
import { anthropicSearchTool, DEFAULT_MODELS, isOutOfCredits } from './ai';
import { contextAsText, getListeningBrief, getTenantContextDoc } from './context';
import { getIntegrationWithSecret, markIntegration } from './integrations';
import { ingestEvent, upsertCompany } from './ingest';
import { getIntake } from './intake';
import { companyNameFromDomain } from './matching';
import { GenericEventSchema, normalizeDomain } from './normalize.ts';
import { EVENT_TYPES, TYPE_LABELS, type EventType } from './scoring.ts';
import { logSignals } from './signal-log';
import { isCreditsExhausted, recordAiUsage, setCreditsExhausted } from './ai-usage';
import { createAdminClient } from './supabase/admin';

export type SourcingTarget = 'fit' | 'audience' | 'all';
export type SourcingSettings = {
  enabled: boolean; target: SourcingTarget; fit_grades: string[]; company_list: string; company_ids: string[];
  signal_types: EventType[]; instructions: string; lookback_days: number; recheck_days: number;
  /** Hyperfokusbolag söks om efter så här många dagar (oftare än övriga). */
  focus_recheck_days: number;
  companies_per_day: number; max_tokens_per_day: number; model: string;
  updated_by: string | null; updated_at: string | null;
};

/** Signaltyper som går att söka efter på webben (inte CRM-aktivitet eller webbesök). */
export const SOURCING_TYPES: EventType[] = ['funding', 'hiring', 'leadership_change', 'expansion', 'acquisition', 'product_launch', 'news'];
export const SOURCING_GRADES = ['A', 'B', 'C', 'D'] as const;

export const DEFAULT_SOURCING: SourcingSettings = {
  enabled: false, target: 'audience', fit_grades: ['A', 'B'], company_list: '', company_ids: [],
  signal_types: ['funding', 'hiring', 'leadership_change', 'expansion', 'acquisition', 'product_launch'],
  instructions: '', lookback_days: 30, recheck_days: 7, focus_recheck_days: 1, companies_per_day: 20, max_tokens_per_day: 300_000, model: '',
  updated_by: null, updated_at: null,
};

const DAY = 86_400_000;

/** Gör om ett visningsnamn ("GPT-6.2 Sol") till ett modell-ID i API:t ("gpt-6.2-sol"). */
export function toModelId(v: unknown): string {
  return String(v ?? '').trim().toLowerCase().replace(/[\s_]+/g, '-').replace(/-+/g, '-').slice(0, 60);
}

/** Kollar att modellen finns på kundens OpenAI-konto. ok=null betyder att det inte gick att avgöra. */
export async function checkOpenAiModel(key: string, id: string): Promise<{ ok: boolean | null; suggestions: string[] }> {
  const get = (path: string) => fetch(`https://api.openai.com/v1/${path}`, { cache: 'no-store', signal: AbortSignal.timeout(10_000), headers: { Authorization: `Bearer ${key}` } });
  try {
    const r = await get(`models/${encodeURIComponent(id)}`);
    if (r.ok) return { ok: true, suggestions: [] };
    if (r.status !== 404 && r.status !== 400) return { ok: null, suggestions: [] };
    // Föreslå modeller med liknande namn, t.ex. samma familj.
    const list = await get('models');
    const ids: string[] = list.ok ? ((await list.json()).data ?? []).map((m: any) => String(m.id)) : [];
    const parts = id.split('-').filter((p) => p.length > 1 && p !== 'gpt');
    const score = (m: string) => parts.filter((p) => m.includes(p)).length + (m.startsWith(id.split('-').slice(0, 2).join('-')) ? 1 : 0);
    const suggestions = ids.filter((m) => /^(gpt|o\d)/.test(m) && score(m) > 0).sort((a, b) => score(b) - score(a) || a.localeCompare(b)).slice(0, 5);
    return { ok: false, suggestions };
  } catch { return { ok: null, suggestions: [] }; }
}

export async function getSourcingSettings(tenantId: string): Promise<SourcingSettings> {
  const { data } = await createAdminClient().from('signal_sourcing').select('*').eq('tenant_id', tenantId).maybeSingle();
  if (!data) return DEFAULT_SOURCING;
  return {
    enabled: Boolean(data.enabled), target: data.target === 'list' ? 'audience' : data.target, fit_grades: data.fit_grades ?? [], company_list: data.company_list ?? '',
    company_ids: data.company_ids ?? [], signal_types: (data.signal_types ?? []).filter((t: string) => (EVENT_TYPES as readonly string[]).includes(t)),
    instructions: data.instructions ?? '', lookback_days: data.lookback_days, recheck_days: data.recheck_days, focus_recheck_days: Math.min(data.focus_recheck_days ?? 1, data.recheck_days),
    companies_per_day: data.companies_per_day, max_tokens_per_day: data.max_tokens_per_day, model: data.model ?? '',
    updated_by: data.updated_by, updated_at: data.updated_at,
  };
}

/** Bolagslistan: en rad per bolag, namn eller domän. Saknade bolag skapas. */
export async function resolveCompanyList(tenantId: string, text: string): Promise<string[]> {
  const db = createAdminClient();
  const lines = [...new Set(text.split(/[\n,;]+/).map((l) => l.trim()).filter(Boolean))].slice(0, 2000);
  const ids: string[] = [];
  for (const line of lines) {
    const looksLikeDomain = !/\s/.test(line) && /\.[a-z]{2,}(\/|$)/i.test(line);
    const domain = looksLikeDomain ? normalizeDomain(line) : null;
    const name = domain ? companyNameFromDomain(domain) : line;
    try { ids.push(await upsertCompany(db, tenantId, { name, domain: domain ?? undefined } as any)); } catch { /* hoppa över ogiltiga rader */ }
  }
  const unique = [...new Set(ids)];
  for (let i = 0; i < unique.length; i += 200) await db.from('companies').update({ in_sourcing: true, unfollowed_at: null, unfollowed_by: null }).eq('tenant_id', tenantId).in('id', unique.slice(i, i + 200));
  return unique;
}

/** Förbrukning de senaste 24 timmarna. */
export async function usageLast24h(tenantId: string) {
  const { data } = await createAdminClient().from('signal_sourcing_runs').select('tokens_in, tokens_out, signals_created')
    .eq('tenant_id', tenantId).gte('started_at', new Date(Date.now() - DAY).toISOString()).limit(5000);
  const rows = data ?? [];
  return {
    companies: rows.length,
    tokens: rows.reduce((s, r) => s + (r.tokens_in ?? 0) + (r.tokens_out ?? 0), 0),
    signals: rows.reduce((s, r) => s + (r.signals_created ?? 0), 0),
  };
}

/** Hur många bolag inställningen omfattar och hur många som står på tur nu. */
export async function countTargets(tenantId: string, s: SourcingSettings) {
  const db = createAdminClient();
  const due = new Date(Date.now() - s.recheck_days * DAY).toISOString();
  const focusDue = new Date(Date.now() - s.focus_recheck_days * DAY).toISOString();
  const head = () => db.from('companies').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId);
  const [a, b, c, d] = await Promise.all([
    scoped(head(), s), scoped(head(), s).or(`sourced_at.is.null,sourced_at.lt.${due}`),
    focused(head()), focused(head()).or(`sourced_at.is.null,sourced_at.lt.${focusDue}`),
  ]);
  return { total: (a.count ?? 0) + (c.count ?? 0), due: (b.count ?? 0) + (d.count ?? 0), focus: c.count ?? 0, focusDue: d.count ?? 0 };
}

/** Hyperfokusbolagen: söks alltid, oavsett vilket urval kunden valt. */
export const focused = (q: any) => q.is('unfollowed_at', null).not('hyperfocus_at', 'is', null);

/** Kundens valda urval, utom hyperfokusbolagen som har ett eget intervall. */
export function scoped(q: any, s: Pick<SourcingSettings, 'target' | 'fit_grades'>) {
  // Bolag som användaren slutat följa söks aldrig, oavsett urval.
  q = q.is('unfollowed_at', null).is('hyperfocus_at', null);
  if (s.target === 'fit') return q.in('fit_grade', s.fit_grades.length ? s.fit_grades : ['A']);
  if (s.target === 'audience') return q.eq('in_sourcing', true);
  return q;
}

async function pickCompanies(tenantId: string, s: SourcingSettings, n: number) {
  const db = createAdminClient();
  const due = new Date(Date.now() - s.recheck_days * DAY).toISOString();
  const focusDue = new Date(Date.now() - s.focus_recheck_days * DAY).toISOString();
  const cols = () => db.from('companies').select('id, name, domain, country, description').eq('tenant_id', tenantId);
  type Row = { id: string; name: string; domain: string | null; country: string | null; description: string | null };
  // Hyperfokus först; resten av omgången går till övriga bolag.
  const { data: f } = await focused(cols()).or(`sourced_at.is.null,sourced_at.lt.${focusDue}`).order('sourced_at', { ascending: true, nullsFirst: true }).limit(n);
  const first = ((f ?? []) as Row[]).map((c) => ({ ...c, focus: true }));
  if (first.length >= n) return first;
  const { data } = await scoped(cols(), s)
    .or(`sourced_at.is.null,sourced_at.lt.${due}`).order('sourced_at', { ascending: true, nullsFirst: true }).order('fit_score', { ascending: false, nullsFirst: false }).limit(n - first.length);
  return [...first, ...((data ?? []) as Row[]).map((c) => ({ ...c, focus: false }))];
}

type FoundSignal = { type?: string; title?: string; summary?: string; url?: string; date?: string; relevance?: string; contact_name?: string; contact_title?: string };

function buildPrompt(c: { name: string; domain: string | null; country: string | null; description: string | null }, s: SourcingSettings, tenantContext: string, listening: string, focus = false) {
  const since = new Date(Date.now() - s.lookback_days * DAY).toISOString().slice(0, 10);
  const types = s.signal_types.map((t) => `${t} (${TYPE_LABELS[t]})`).join(', ');
  return `You are a B2B sales researcher. Search the web for recent buying signals about ONE company.

COMPANY: ${c.name}${c.domain ? ` (website: ${c.domain})` : ''}${c.country ? `, ${c.country}` : ''}${c.description ? `\nWhat it does: ${c.description.slice(0, 400)}` : ''}

Only report events published on or after ${since}. Signal types to look for: ${types}.
${listening ? `\nWHAT WE LISTEN FOR:\n${listening.slice(0, 2500)}\n` : ''}${tenantContext ? `\nABOUT US (the seller):\n${tenantContext.slice(0, 2500)}\n` : ''}${s.instructions ? `\nEXTRA INSTRUCTIONS:\n${s.instructions.slice(0, 1500)}\n` : ''}
Rules:
- Only real, verifiable events about this exact company (check the name and website – ignore namesakes).
- Every signal needs a source URL. Do not guess or invent anything. If nothing relevant is found, return an empty list.
- At most ${focus ? 8 : 5} signals, most relevant first.${focus ? '\n- This is a key account we follow very closely: search several angles (news, press releases, the company website, job ads, people changes) and include smaller events too, with the right relevance.' : ''}

Answer with ONLY this JSON, no other text:
{"signals":[{"type":"one of: ${s.signal_types.join(', ')}","title":"short headline","summary":"1-2 sentences on what happened and why it matters","url":"source URL","date":"YYYY-MM-DD","relevance":"strong|medium|weak","contact_name":"only if the signal is about a named person","contact_title":"their role"}]}`;
}

async function openAiSearch(key: string, model: string, prompt: string) {
  const call = (tool: string) => fetch('https://api.openai.com/v1/responses', {
    method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(120_000),
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, tools: [{ type: tool }], input: prompt, max_output_tokens: 2500 }),
  });
  let r = await call('web_search');
  if (r.status === 400) r = await call('web_search_preview');
  if (!r.ok) throw new Error(`OpenAI ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const d = await r.json();
  const text = (d.output ?? []).filter((i: any) => i.type === 'message')
    .flatMap((i: any) => (i.content ?? []).filter((c: any) => c.type === 'output_text').map((c: any) => String(c.text ?? ''))).join('');
  return { text, tokensIn: Number(d.usage?.input_tokens ?? 0), tokensOut: Number(d.usage?.output_tokens ?? 0), searches: (d.output ?? []).filter((i: any) => i.type === 'web_search_call').length };
}

/** Reserv: samma sökning med Claude och dess webbsökning, när OpenAI saknar krediter. */
async function anthropicSearch(key: string, model: string, prompt: string) {
  const messages: any[] = [{ role: 'user', content: prompt }];
  let text = '', tokensIn = 0, tokensOut = 0, searches = 0;
  for (let turn = 0; turn < 4; turn++) {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(120_000),
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model, max_tokens: 6000, messages, tools: [{ type: anthropicSearchTool(model), name: 'web_search', max_uses: 5 }] }),
    });
    if (!r.ok) throw new Error(`Anthropic ${r.status}: ${(await r.text()).slice(0, 300)}`);
    const d = await r.json();
    tokensIn += Number(d.usage?.input_tokens ?? 0); tokensOut += Number(d.usage?.output_tokens ?? 0);
    searches += Number(d.usage?.server_tool_use?.web_search_requests ?? 0);
    text += (d.content ?? []).filter((b: any) => b.type === 'text').map((b: any) => String(b.text ?? '')).join('');
    if (d.stop_reason !== 'pause_turn') break;
    messages.push({ role: 'assistant', content: d.content });
  }
  return { text, tokensIn, tokensOut, searches };
}

type Searcher = { provider: 'openai' | 'anthropic'; model: string; run: (prompt: string) => Promise<{ text: string; tokensIn: number; tokensOut: number; searches: number }> };

/** OpenAI först; Claude som reserv om det är kopplat (eller om bara Claude finns). */
async function searchers(tenantId: string, s: SourcingSettings): Promise<Searcher[]> {
  const [o, a] = await Promise.all([
    getIntegrationWithSecret(tenantId, { provider: 'openai' }),
    getIntegrationWithSecret(tenantId, { provider: 'anthropic' }),
  ]);
  const list: Searcher[] = [];
  if (o) {
    const model = toModelId(s.model) || toModelId(o.config.model) || DEFAULT_MODELS.openai;
    list.push({ provider: 'openai', model, run: (p) => openAiSearch(o.secret, model, p) });
  }
  const aKey = a?.secret ?? process.env.ANTHROPIC_API_KEY;
  if (aKey) {
    const model = toModelId(a?.config.model) || process.env.ANTHROPIC_MODEL || DEFAULT_MODELS.anthropic;
    list.push({ provider: 'anthropic', model, run: (p) => anthropicSearch(aKey, model, p) });
  }
  return list;
}

function parseSignals(text: string): FoundSignal[] {
  const start = text.indexOf('{'); const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return [];
  try {
    const d = JSON.parse(text.slice(start, end + 1));
    return Array.isArray(d.signals) ? d.signals.slice(0, 8) : [];
  } catch { return []; }
}

export type SourcingResult = { companies: number; signals_created: number; tokens: number; stopped?: string; error?: string; failed?: number };

/** Kör ett omgång sökningar för en kund, inom dygnets tak för bolag och tokens. */
export async function runSourcing(tenantId: string, opts: { trigger: 'cron' | 'manual'; maxCompanies: number; deadline: number; force?: boolean }): Promise<SourcingResult> {
  const s = await getSourcingSettings(tenantId);
  if (!s.enabled && !opts.force) return { companies: 0, signals_created: 0, tokens: 0, stopped: 'disabled' };
  if (!s.signal_types.length) return { companies: 0, signals_created: 0, tokens: 0, stopped: 'no_signal_types' };
  const engines = await searchers(tenantId, s);
  if (!engines.length) return { companies: 0, signals_created: 0, tokens: 0, stopped: 'no_openai' };
  let engine = 0;
  const used = await usageLast24h(tenantId);
  const leftCompanies = s.companies_per_day - used.companies;
  let leftTokens = s.max_tokens_per_day - used.tokens;
  if (leftCompanies <= 0) return { companies: 0, signals_created: 0, tokens: 0, stopped: 'daily_company_limit' };
  if (leftTokens <= 0) return { companies: 0, signals_created: 0, tokens: 0, stopped: 'daily_token_limit' };
  const companies = await pickCompanies(tenantId, s, Math.min(opts.maxCompanies, leftCompanies));
  if (!companies.length) return { companies: 0, signals_created: 0, tokens: 0, stopped: 'nothing_due' };

  const db = createAdminClient();
  const [doc, listening, intake] = await Promise.all([getTenantContextDoc(tenantId), getListeningBrief(tenantId), getIntake(tenantId)]);
  const tenantContext = contextAsText(doc, 2500);
  const since = Date.now() - s.lookback_days * DAY;
  const res: SourcingResult = { companies: 0, signals_created: 0, tokens: 0, failed: 0 };

  for (const c of companies) {
    if (Date.now() > opts.deadline) { res.stopped = 'time'; break; }
    if (leftTokens <= 0) { res.stopped = 'daily_token_limit'; break; }
    const model = engines[engine].model;
    const run = { tenant_id: tenantId, company_id: c.id, company_name: c.name, trigger: opts.trigger, model, tokens_in: 0, tokens_out: 0, signals_found: 0, signals_created: 0, error: null as string | null };
    try {
      // Hyperfokus: alla signaltyper och en bredare sökning.
      const cs = c.focus ? { ...s, signal_types: SOURCING_TYPES } : s;
      const prompt = buildPrompt(c, cs, tenantContext, listening.content, c.focus);
      let out;
      for (;;) {
        try { out = await engines[engine].run(prompt); break; } catch (e) {
          if (isCreditsExhausted(e)) await setCreditsExhausted(tenantId, engines[engine].provider, true, String((e as any)?.message ?? e));
          // Slut på krediter/tokens: byt till nästa leverantör och fortsätt omgången med den.
          if (!isOutOfCredits(e) || engine >= engines.length - 1) throw e;
          const from = engines[engine], to = engines[engine + 1];
          await markIntegration(tenantId, from.provider, { last_error: `${String((e as any)?.message ?? e).slice(0, 200)} – Signal Sourcing used ${to.provider === 'anthropic' ? 'Claude (Anthropic)' : 'ChatGPT (OpenAI)'} instead.` }).catch(() => {});
          engine++;
          run.model = engines[engine].model;
        }
      }
      run.tokens_in = out.tokensIn; run.tokens_out = out.tokensOut;
      await recordAiUsage(tenantId, { provider: engines[engine].provider, model: run.model, tokensIn: out.tokensIn, tokensOut: out.tokensOut, searches: out.searches }, 'signal-sourcing');
      const found = parseSignals(out.text);
      run.signals_found = found.length;
      for (const f of found) {
        const type = (cs.signal_types as string[]).includes(String(f.type)) ? f.type as EventType : null;
        if (!type || !f.title || !f.url) continue;
        const when = f.date ? Date.parse(f.date) : NaN;
        if (!isNaN(when) && when < since - DAY) continue;
        const parsed = GenericEventSchema.safeParse({
          company: { name: c.name, domain: c.domain ?? undefined },
          contact: f.contact_name ? { full_name: f.contact_name, title: f.contact_title || undefined } : undefined,
          event: { type, title: f.title, summary: f.summary, url: f.url, occurred_at: f.date, relevance: f.relevance },
        });
        if (!parsed.success) continue;
        // Kopplas direkt till det bevakade bolaget (och personen om signalen gäller någon) och syns alltid i desken.
        const r = await ingestEvent(db, tenantId, {
          ...parsed.data, source: 'ai_research', raw: { via: 'signal-sourcing', model: run.model }, company_id: c.id,
          about: f.contact_name ? 'contact' : 'company', details: { sourced_via: 'Signal Sourcing' },
        }, intake);
        if (r.status === 'created') run.signals_created++;
        await logSignals(tenantId, [{ channel: 'api', channel_ref: 'Signal Sourcing', status: r.status, event_id: r.event_id, company_id: r.company_id, company_name: c.name, title: f.title, error: r.error, payload: f }]);
      }
    } catch (e: any) {
      run.error = String(e?.message ?? e).slice(0, 500);
      res.failed!++;
    }
    await db.from('companies').update({ sourced_at: new Date().toISOString() }).eq('id', c.id);
    await db.from('signal_sourcing_runs').insert(run);
    const spent = run.tokens_in + run.tokens_out;
    leftTokens -= spent;
    res.tokens += spent; res.companies++; res.signals_created += run.signals_created;
    // Stoppa hela omgången om nyckeln, kontot eller modellen inte fungerar (och ingen reserv finns kvar).
    if (run.error && /(OpenAI|Anthropic) (401|402|403|429|529)|Invalid model|model_not_found|does not exist|credit balance|insufficient_quota/i.test(run.error)) { res.error = run.error; break; }
  }
  return res;
}

/** Hur ofta schemaläggaren faktiskt kör jobbet (median av senaste intervallen), i ms. null om det inte går att avgöra. */
export async function sourcingCronInterval(): Promise<number | null> {
  const { data } = await createAdminClient().from('cron_runs').select('started_at').eq('job', 'signal-sourcing').order('started_at', { ascending: false }).limit(12);
  const t = (data ?? []).map((r) => Date.parse(r.started_at)).filter(Number.isFinite);
  const gaps = t.slice(0, -1).map((x, i) => x - t[i + 1]).filter((g) => g > 60_000).sort((a, b) => a - b);
  return gaps.length ? gaps[Math.floor(gaps.length / 2)] : null;
}

/** Antal körningar per dygn, utifrån hur ofta jobbet körs (varje timme på Vercel Pro, en gång per dygn på Hobby). */
export const runsPerDay = (interval: number | null) => (interval ? Math.min(96, Math.max(1, Math.round(DAY / interval))) : 24);

/** Schemalagda jobbet: varje kund med påslaget flöde får sin andel av dygnets volym per körning. */
export async function dispatchSourcing(deadline: number) {
  const [{ data }, interval] = await Promise.all([
    createAdminClient().from('signal_sourcing').select('tenant_id, companies_per_day').eq('enabled', true),
    sourcingCronInterval(),
  ]);
  const out: Record<string, SourcingResult> = {};
  for (const row of data ?? []) {
    if (Date.now() > deadline) break;
    const perHour = Math.max(1, Math.ceil(row.companies_per_day / runsPerDay(interval)));
    try {
      out[row.tenant_id] = await runSourcing(row.tenant_id, { trigger: 'cron', maxCompanies: perHour, deadline });
    } catch (e: any) {
      out[row.tenant_id] = { companies: 0, signals_created: 0, tokens: 0, error: String(e?.message ?? e).slice(0, 300) };
    }
  }
  return out;
}
