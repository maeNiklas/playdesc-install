import 'server-only';
import { createAdminClient } from './supabase/admin';
import { countTargets, focused, getSourcingSettings, runsPerDay, scoped, usageLast24h, type SourcingResult, type SourcingSettings } from './signal-sourcing';
import { getIntegrationWithSecret } from './integrations';

const H = 3_600_000;
const DAY = 24 * H;

export type SourcingTone = 'ok' | 'wait' | 'warn' | 'err' | 'off';
export type SourcingStatus = {
  tone: SourcingTone;
  /** Kort rubrik, t.ex. "Paused – daily limit reached". */
  headline: string;
  /** Varför, i en mening eller två. */
  why: string;
  /** Vad användaren kan göra (om något). */
  fix: string | null;
  /** När schemaläggaren väntas köra nästa gång, och när det faktiskt börjar sökas igen. */
  nextRunAt: string | null;
  resumesAt: string | null;
  lastRunAt: string | null;
  intervalMin: number | null;
  perRun: number;
  due: number; total: number;
  /** Ungefär när alla som står på tur är genomsökta. */
  doneAt: string | null;
  recent: { at: string; companies: number; signals: number; stopped: string | null; error: string | null }[];
};

const STOP: Record<string, string> = {
  disabled: 'flow off', no_openai: 'no AI connected', no_signal_types: 'no signal types', daily_company_limit: 'daily company limit reached',
  daily_token_limit: 'daily token budget used up', nothing_due: 'nothing due', time: 'time limit – continued next run',
};
export const stopLabel = (s: string | null) => (s ? STOP[s] ?? s : null);

/** Förklarar läget för Signal Sourcing: kör den, varför står den still och när händer något nästa gång. */
export async function sourcingStatus(tenantId: string): Promise<SourcingStatus> {
  const db = createAdminClient();
  const s = await getSourcingSettings(tenantId);
  const since24 = new Date(Date.now() - DAY).toISOString();
  const [usage, targets, openai, claude, { data: cron }, { data: window }, nextDue] = await Promise.all([
    usageLast24h(tenantId), countTargets(tenantId, s),
    getIntegrationWithSecret(tenantId, { provider: 'openai' }), getIntegrationWithSecret(tenantId, { provider: 'anthropic' }),
    db.from('cron_runs').select('started_at, status, summary, error').eq('job', 'signal-sourcing').order('started_at', { ascending: false }).limit(48),
    // Körningar under senaste dygnet, äldst först: när den äldsta faller ur fönstret frigörs utrymme i dygnstaket.
    db.from('signal_sourcing_runs').select('started_at, tokens_in, tokens_out').eq('tenant_id', tenantId).gte('started_at', since24).order('started_at', { ascending: true }).limit(5000),
    // Det bolag som står på tur först när inget står på tur nu.
    nextDueAt(tenantId, s),
  ]);
  const runs = (cron ?? []) as { started_at: string; status: string; summary: Record<string, SourcingResult> | null; error: string | null }[];
  const now = Date.now();

  // Schemat: härleds från hur ofta jobbet faktiskt har körts (fungerar oavsett om det är Vercel Cron, Pro eller GitHub Actions).
  const times = runs.map((r) => Date.parse(r.started_at)).filter(Number.isFinite);
  const gaps = times.slice(0, -1).map((t, i) => t - times[i + 1]).filter((g) => g > 60_000).sort((a, b) => a - b);
  const interval = gaps.length ? gaps[Math.floor(gaps.length / 2)] : null;
  const lastRun = times[0] ?? null;
  let nextRun = lastRun && interval ? lastRun + interval : null;
  while (nextRun && interval && nextRun < now - 5 * 60_000) nextRun += interval; // missad körning → nästa i takten
  const stale = !lastRun || (interval ? now - lastRun > Math.max(3 * interval, 3 * H) : now - lastRun > 26 * H);

  const perRun = Math.max(1, Math.ceil(s.companies_per_day / runsPerDay(interval)));
  const recent = runs.filter((r) => r.summary && r.summary[tenantId]).slice(0, 8).map((r) => {
    const x = r.summary![tenantId];
    return { at: r.started_at, companies: x.companies ?? 0, signals: x.signals_created ?? 0, stopped: x.stopped ?? null, error: x.error ?? null };
  });
  const last = recent[0] ?? null;

  // När frigörs dygnstaket? Räkna fram när tillräckligt många gamla körningar har fallit ur 24-timmarsfönstret.
  const w = (window ?? []) as { started_at: string; tokens_in: number; tokens_out: number }[];
  const companyFreeAt = usage.companies >= s.companies_per_day && w.length
    ? Date.parse(w[Math.max(0, w.length - s.companies_per_day)].started_at) + DAY : null;
  let tokenFreeAt: number | null = null;
  if (usage.tokens >= s.max_tokens_per_day) {
    let left = usage.tokens;
    for (const r of w) { left -= (r.tokens_in ?? 0) + (r.tokens_out ?? 0); if (left < s.max_tokens_per_day) { tokenFreeAt = Date.parse(r.started_at) + DAY; break; } }
  }
  const afterRun = (t: number | null) => {
    if (!t) return null;
    if (!nextRun || !interval) return t;
    let n = nextRun; while (n < t) n += interval; return n;
  };
  const iso = (t: number | null) => (t ? new Date(t).toISOString() : null);
  const runsLeft = targets.due ? Math.ceil(targets.due / perRun) : 0;
  const doneAt = targets.due && interval && nextRun ? iso(nextRun + (runsLeft - 1) * interval) : null;

  const base = {
    nextRunAt: iso(nextRun), lastRunAt: iso(lastRun), intervalMin: interval ? Math.round(interval / 60_000) : null,
    perRun, due: targets.due, total: targets.total, doneAt, recent,
  };
  const target = s.target === 'audience' ? 'the companies added to Signal Sourcing' : s.target === 'fit' ? `companies with ICP grade ${s.fit_grades.join('/')}` : 'all companies';

  if (!s.enabled) return { ...base, tone: 'off', headline: 'Off', why: 'The automatic flow is turned off, so nothing is searched on schedule. “Run now” still works.', fix: 'Tick “Turn on automatic Signal Sourcing” below and save.', resumesAt: null };
  if (!openai && !claude && !process.env.ANTHROPIC_API_KEY) return { ...base, tone: 'err', headline: 'Stopped – no AI connected', why: 'Signal Sourcing searches with ChatGPT (OpenAI) or Claude (Anthropic), and neither is connected.', fix: 'Connect one under Settings → AI.', resumesAt: null };
  if (!s.signal_types.length) return { ...base, tone: 'err', headline: 'Stopped – no signal types', why: 'No signal types are selected, so there is nothing to look for.', fix: 'Choose at least one signal type below.', resumesAt: null };
  if (!targets.total) return {
    ...base, tone: 'warn', headline: 'Idle – no companies to search',
    why: `The flow searches ${target}, and there are none.`,
    fix: s.target === 'audience' ? 'Add companies with “+ Add to Signal Sourcing” on a company page, paste a list below, or change which companies to search.' : 'Change which companies to search below, or grade more companies with Evaluate fit.',
    resumesAt: null,
  };
  if (stale) return {
    ...base, tone: 'err', headline: lastRun ? 'Stopped – the scheduler has not run' : 'Waiting for the first scheduled run',
    why: lastRun ? `The scheduled job has not run for ${Math.round((now - lastRun) / H)} hours, so nothing is searched automatically.` : 'The scheduled job has not run yet.',
    fix: 'Check Health under Settings. On Vercel, the cron jobs must be enabled for the project.', resumesAt: null,
  };
  if (companyFreeAt) return {
    ...base, tone: 'wait', headline: 'Paused – daily company limit reached',
    why: `${usage.companies} of ${s.companies_per_day} companies have been searched in the last 24 hours.`,
    fix: 'Raise “Companies per day” below to search more.', resumesAt: iso(afterRun(companyFreeAt)),
  };
  if (tokenFreeAt || usage.tokens >= s.max_tokens_per_day) return {
    ...base, tone: 'wait', headline: 'Paused – daily token budget used up',
    why: `${usage.tokens.toLocaleString('en-US')} of ${s.max_tokens_per_day.toLocaleString('en-US')} tokens were used in the last 24 hours.`,
    fix: 'Raise “Max tokens per day” below to search more.', resumesAt: iso(afterRun(tokenFreeAt)),
  };
  if (last?.error) return {
    ...base, tone: 'err', headline: 'Error on the last run',
    why: last.error.slice(0, 300),
    fix: /401|403|key/i.test(last.error) ? 'Check the AI key under Settings → AI.' : /quota|credit|billing|402|429/i.test(last.error) ? 'The AI account may be out of credits – top up, or connect the other AI as backup.' : 'It is retried automatically on the next run.',
    resumesAt: iso(nextRun),
  };
  if (!targets.due) {
    const nd = nextDue;
    return {
      ...base, tone: 'wait', headline: 'Up to date – waiting for the next re-check',
      why: `All ${targets.total} ${targets.total === 1 ? 'company has' : 'companies have'} been searched within the last ${s.recheck_days} days${targets.focus ? ` (hyperfocus companies within ${s.focus_recheck_days === 1 ? 'the last day' : `${s.focus_recheck_days} days`})` : ''}, so none is due yet.`,
      fix: s.recheck_days > 1 ? 'Lower “Check each company again after” below to search more often, or add more companies.' : null,
      resumesAt: iso(afterRun(nd)),
    };
  }
  return {
    ...base, tone: 'ok', headline: 'Running',
    why: `${targets.due} of ${targets.total} companies are due. Each run searches up to ${perRun} ${perRun === 1 ? 'company' : 'companies'} (${s.companies_per_day} per day spread over the day).`,
    fix: perRun === 1 && targets.due > 24 ? 'Raise “Companies per day” below to get through them faster.' : null,
    resumesAt: iso(nextRun),
  };
}

/** När nästa bolag blir aktuellt att söka igen: det som sökts längst sedan, i urvalet eller bland hyperfokusbolagen. */
async function nextDueAt(tenantId: string, s: SourcingSettings): Promise<number | null> {
  const q = () => createAdminClient().from('companies').select('sourced_at').eq('tenant_id', tenantId).not('sourced_at', 'is', null);
  const [a, b] = await Promise.all([scoped(q(), s), focused(q())].map((x: any) => x.order('sourced_at', { ascending: true }).limit(1).maybeSingle())) as { data: { sourced_at: string } | null }[];
  const t = [a.data && Date.parse(a.data.sourced_at) + s.recheck_days * DAY, b.data && Date.parse(b.data.sourced_at) + s.focus_recheck_days * DAY].filter((x): x is number => Boolean(x));
  return t.length ? Math.min(...t) : null;
}
