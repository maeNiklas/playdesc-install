import Link from 'next/link';
import { getTenantContext } from '@/lib/auth';
import { listIntegrations } from '@/lib/integrations';
import { countTargets, getSourcingSettings, SOURCING_GRADES, SOURCING_TYPES, toModelId, usageLast24h } from '@/lib/signal-sourcing';
import { DEFAULT_MODELS } from '@/lib/ai';
import { TYPE_LABELS } from '@/lib/desk';
import { createAdminClient } from '@/lib/supabase/admin';
import { Sidebar } from '../../../components/Sidebar';
import { runSourcingNow, saveSourcing } from './actions';
import { sourcingStatus, stopLabel, type SourcingStatus } from '@/lib/sourcing-status';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const fmt = (n: number) => n.toLocaleString('en-US');
const pct = (a: number, b: number) => `${Math.min(100, Math.round((a / Math.max(1, b)) * 100))}%`;

export default async function SignalSourcingPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ saved?: string; listed?: string; ran?: string; err?: string; model?: string }> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getTenantContext(slug);
  const t = ctx.tenant.id;
  const [s, usage, integrations, { data: runs }] = await Promise.all([
    getSourcingSettings(t), usageLast24h(t), listIntegrations(t),
    createAdminClient().from('signal_sourcing_runs').select('id, company_id, company_name, started_at, trigger, model, tokens_in, tokens_out, signals_found, signals_created, error')
      .eq('tenant_id', t).order('started_at', { ascending: false }).limit(25),
  ]);
  const [targets, { count: audience }, status] = await Promise.all([
    countTargets(t, s),
    createAdminClient().from('companies').select('id', { count: 'exact', head: true }).eq('tenant_id', t).eq('in_sourcing', true),
    sourcingStatus(t),
  ]);
  const openai = integrations.find((i) => i.provider === 'openai');
  const claude = integrations.find((i) => i.provider === 'anthropic');
  const canSearch = Boolean(openai || claude || process.env.ANTHROPIC_API_KEY);
  const model = toModelId(s.model) || toModelId(openai?.config?.model) || DEFAULT_MODELS.openai;
  const ro = !ctx.canManage;
  const base = `/t/${slug}`;
  // Så många bolag hinns med per dygn i praktiken: oftast tar tokens slut före antalet bolag.
  const perCompany = usage.companies ? usage.tokens / usage.companies : 0;
  const capacity = Math.max(1, Math.min(s.companies_per_day, perCompany ? Math.floor(s.max_tokens_per_day / perCompany) : s.companies_per_day));

  return (
    <div className="app">
      <Sidebar email={ctx.email} isPlatformAdmin={ctx.isPlatformAdmin} memberships={ctx.memberships} tenant={ctx.tenant} canManage={ctx.canManage} active="signal-sourcing" />
      <div className="main">
        <div className="topbar"><div className="crumb"><span className="av" style={{ background: '#0d9488' }}>S</span>{ctx.tenant.name} · Signal Sourcing</div></div>
        <div className="page"><div className="page-inner">
          {sp.saved && <div className="notice">Saved.{sp.listed ? ` ${sp.listed} companies added to the audience.` : ''}</div>}
          {sp.model && <div className={`notice${/not a model/.test(sp.model) ? ' err' : ''}`}>{sp.model}</div>}
          {sp.ran && <div className="notice">{sp.ran}</div>}
          {sp.err && <div className="notice err">{sp.err}</div>}
          {!canSearch && <div className="notice err">Signal Sourcing uses ChatGPT (OpenAI) with web search, and Claude (Anthropic) as backup if OpenAI runs out of credits. <Link href={`${base}/settings`}>Connect one of them under Settings</Link> first.</div>}

          <div className="card">
            <h2>Signal Sourcing</h2>
            <p className="muted" style={{ margin: 0 }}>
              An automatic flow that searches the web for new signals on the companies you choose, using OpenAI with web search (Claude takes over if OpenAI runs out of credits or tokens). It runs on a schedule (see when below) and spreads
              the daily volume over the day. Every hit is saved as a signal on the company (and on the person, if it names one), and the company goes straight to Opportunity Desk – whatever your signal sensitivity.
            </p>
            <StatusPanel st={status} />
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
              <Stat label="Companies, last 24 h" value={`${fmt(usage.companies)} / ${fmt(s.companies_per_day)}`} bar={pct(usage.companies, s.companies_per_day)} />
              <Stat label="OpenAI tokens, last 24 h" value={`${fmt(usage.tokens)} / ${fmt(s.max_tokens_per_day)}`} bar={pct(usage.tokens, s.max_tokens_per_day)} />
              <Stat label="New signals, last 24 h" value={fmt(usage.signals)} sub={`${fmt(targets.due)} of ${fmt(targets.total)} companies due for a check`} />
            </div>
            {!ro && (
              <form action={runSourcingNow.bind(null, slug)} className="acts">
                <button className="btn" disabled={!canSearch}>Run now (up to 5 companies)</button>
                <span className="muted" style={{ fontSize: 12 }}>Counts towards today’s limits. Uses the saved settings, even when the flow is off.</span>
              </form>
            )}
          </div>

          <form action={saveSourcing.bind(null, slug)} className="card">
            <h2>Flow settings</h2>
            {ro && <div className="notice">Only admins can change these settings.</div>}
            <fieldset disabled={ro} style={{ border: 0, padding: 0, margin: 0, display: 'grid', gap: 18 }}>
              <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontWeight: 600 }}>
                <input type="checkbox" name="enabled" defaultChecked={s.enabled} /> Turn on automatic Signal Sourcing
              </label>

              <div>
                <h3 style={{ margin: '0 0 6px' }}>1. Which companies to search</h3>
                <div style={{ display: 'grid', gap: 8 }}>
                  <label style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <input type="radio" name="target" value="fit" defaultChecked={s.target === 'fit'} /> Companies with ICP grade
                    {SOURCING_GRADES.map((g) => (
                      <label key={g} style={{ display: 'inline-flex', gap: 4, alignItems: 'center', marginLeft: 6 }}>
                        <input type="checkbox" name="fit_grades" value={g} defaultChecked={s.fit_grades.includes(g)} /> {g}
                      </label>
                    ))}
                  </label>
                  <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <input type="radio" name="target" value="audience" defaultChecked={s.target === 'audience'} /> Only companies in the Signal Sourcing audience
                    <Link href={`${base}/companies?audience=1`} className="chip c-src">{fmt(audience ?? 0)} companies</Link>
                  </label>
                  <span className="muted" style={{ fontSize: 12 }}>Add or remove a company with the “Signal Sourcing” button on its company page. You can also paste several at once:</span>
                  <textarea name="company_list" rows={4} defaultValue="" placeholder={'Add to the audience – one company per line, a name or a website, e.g.\nVolvo Cars\nspotify.com'} style={{ width: '100%' }} />
                  <span className="muted" style={{ fontSize: 12 }}>Companies that are not in playdesc yet are created when you save.</span>
                  <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <input type="radio" name="target" value="all" defaultChecked={s.target === 'all'} /> All companies in the database
                  </label>
                  <span style={{ fontSize: 13 }}>★ <Link href={`${base}/companies?focus=1`}>{fmt(targets.focus)} hyperfocus {targets.focus === 1 ? 'company' : 'companies'}</Link> <span className="muted">– always searched first, whatever you choose above, and for all signal types.</span></span>
                  {targets.focus > capacity * s.focus_recheck_days && <div className="notice err">You have {fmt(targets.focus)} hyperfocus companies, but your daily limits only have room for about {fmt(capacity)} searches a day. They are searched less often than you chose, and other companies are not searched at all. Raise the limits below, or keep fewer companies in hyperfocus.</div>}
                  {targets.focus > 0 && targets.focus <= capacity * s.focus_recheck_days && <span className="muted" style={{ fontSize: 12 }}>They use about {fmt(Math.ceil(targets.focus / s.focus_recheck_days))} of the roughly {fmt(capacity)} searches a day your limits have room for.</span>}
                </div>
              </div>

              <div>
                <h3 style={{ margin: '0 0 6px' }}>2. What to look for</h3>
                <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
                  {SOURCING_TYPES.map((ty) => (
                    <label key={ty} style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                      <input type="checkbox" name="signal_types" value={ty} defaultChecked={s.signal_types.includes(ty)} /> {TYPE_LABELS[ty]}
                    </label>
                  ))}
                </div>
                <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginTop: 10 }}>
                  <label>Look back (days)<br /><input type="number" name="lookback_days" min={1} max={365} defaultValue={s.lookback_days} style={{ width: 120 }} /></label>
                  <label>Check each company again after (days)<br /><input type="number" name="recheck_days" min={1} max={365} defaultValue={s.recheck_days} style={{ width: 120 }} /></label>
                  <label>★ Hyperfocus companies again after (days)<br /><input type="number" name="focus_recheck_days" min={1} max={365} defaultValue={s.focus_recheck_days} style={{ width: 120 }} /></label>
                </div>
                <label style={{ display: 'block', marginTop: 10 }}>Extra instructions (optional)<br />
                  <textarea name="instructions" rows={3} defaultValue={s.instructions} placeholder="E.g. focus on Nordic news, ignore job ads for interns" style={{ width: '100%' }} />
                </label>
                <span className="muted" style={{ fontSize: 12 }}>The search also uses your Context and “What to listen for”.</span>
              </div>

              <div>
                <h3 style={{ margin: '0 0 6px' }}>3. Volume and OpenAI budget</h3>
                <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                  <label>Companies per day<br /><input type="number" name="companies_per_day" min={1} max={1000} defaultValue={s.companies_per_day} style={{ width: 140 }} /></label>
                  <label>Max OpenAI tokens per day<br /><input type="number" name="max_tokens_per_day" min={1000} max={50000000} step={1000} defaultValue={s.max_tokens_per_day} style={{ width: 160 }} /></label>
                  <label>OpenAI model<br /><input name="model" defaultValue={s.model} placeholder={model} style={{ width: 160 }} /></label>
                </div>
                <p className="muted" style={{ fontSize: 12, margin: '8px 0 0' }}>
                  “Per day” means the last 24 hours. The flow stops when either limit is reached and continues when there is room again. A web search
                  usually uses 5,000–30,000 tokens per company, so one search can go slightly over the budget before it stops. Leave the model empty to use {model}. Write the model’s API ID (for example gpt-4.1-mini), not the name shown in ChatGPT – it is checked against your OpenAI account when you save.
                </p>
              </div>

              {!ro && <div className="acts"><button className="btn primary">Save settings</button>{s.updated_at && <span className="muted" style={{ fontSize: 12 }}>Last saved {new Date(s.updated_at).toLocaleString('en-GB', { timeZone: 'Europe/Stockholm' })}{s.updated_by ? ` by ${s.updated_by}` : ''}</span>}</div>}
            </fieldset>
          </form>

          {(runs?.length ?? 0) > 0 && (
            <div className="card">
              <h2>Latest searches</h2>
              <table className="plain">
                <thead><tr><th>When</th><th>Company</th><th>Signals</th><th>Tokens</th><th>Run</th></tr></thead>
                <tbody>
                  {runs!.map((r) => (
                    <tr key={r.id}>
                      <td className="muted" style={{ whiteSpace: 'nowrap' }}>{new Date(r.started_at).toLocaleString('en-GB', { timeZone: 'Europe/Stockholm', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</td>
                      <td>{r.company_id ? <Link href={`${base}/companies/${r.company_id}`}>{r.company_name}</Link> : r.company_name}{r.error && <div className="err-text" style={{ fontSize: 12 }}>{r.error}</div>}</td>
                      <td>{r.signals_created} new{r.signals_found > r.signals_created ? <span className="muted"> ({r.signals_found} found)</span> : null}</td>
                      <td className="muted">{fmt((r.tokens_in ?? 0) + (r.tokens_out ?? 0))}</td>
                      <td className="muted">{r.trigger === 'manual' ? 'Manual' : 'Hourly'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div></div>
      </div>
    </div>
  );
}

const TONE: Record<SourcingStatus['tone'], { color: string; icon: string }> = {
  ok: { color: '#16a34a', icon: '●' }, wait: { color: '#2563eb', icon: '◷' }, warn: { color: '#d97706', icon: '!' }, err: { color: '#dc2626', icon: '■' }, off: { color: '#94a3b8', icon: '○' },
};

/** "today 14:23", "tomorrow 04:40", "Fri 19 Dec 09:23" i svensk tid, plus "(in 23 min)". */
function when(iso: string | null, rel = true) {
  if (!iso) return '–';
  const d = new Date(iso);
  const tz = 'Europe/Stockholm';
  const day = (x: Date) => x.toLocaleDateString('en-CA', { timeZone: tz });
  const now = new Date();
  const time = d.toLocaleTimeString('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' });
  const tomorrow = new Date(now.getTime() + 86_400_000);
  const label = day(d) === day(now) ? `today ${time}` : day(d) === day(tomorrow) ? `tomorrow ${time}` : `${d.toLocaleDateString('en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short' })} ${time}`;
  if (!rel) return label;
  const min = Math.round((d.getTime() - now.getTime()) / 60_000);
  const r = Math.abs(min) < 60 ? `${Math.abs(min)} min` : Math.abs(min) < 48 * 60 ? `${Math.round(Math.abs(min) / 60)} h` : `${Math.round(Math.abs(min) / 1440)} days`;
  return `${label} (${min >= 0 ? `in ${r}` : `${r} ago`})`;
}

function StatusPanel({ st }: { st: SourcingStatus }) {
  const t = TONE[st.tone];
  const rows: [string, string][] = [];
  if (st.resumesAt && st.tone !== 'ok') rows.push(['Searching resumes', when(st.resumesAt)]);
  rows.push(['Next scheduled run', st.nextRunAt ? when(st.nextRunAt) : 'Not known yet']);
  rows.push(['Last scheduled run', st.lastRunAt ? when(st.lastRunAt) : 'Never']);
  if (st.intervalMin) rows.push(['Schedule', st.intervalMin >= 1380 ? 'Once a day' : st.intervalMin >= 55 && st.intervalMin <= 65 ? 'Every hour' : `About every ${st.intervalMin} min`]);
  rows.push(['Per run', `Up to ${st.perRun} ${st.perRun === 1 ? 'company' : 'companies'}`]);
  if (st.tone === 'ok' && st.doneAt) rows.push(['All due companies done', `≈ ${when(st.doneAt, false)}`]);
  return (
    <div className="ss-status" style={{ ['--tone' as any]: t.color }}>
      <div className="ss-status-head">
        <span className="ss-dot" aria-hidden="true">{t.icon}</span>
        <div>
          <b>{st.headline}</b>
          <p>{st.why}</p>
          {st.fix && <p className="ss-fix">→ {st.fix}</p>}
        </div>
      </div>
      <dl className="ss-rows">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {st.recent.length > 0 && (
        <details className="ss-recent">
          <summary>Last {st.recent.length} scheduled runs for this workspace</summary>
          <table className="plain">
            <thead><tr><th>When</th><th>Companies</th><th>New signals</th><th>Result</th></tr></thead>
            <tbody>{st.recent.map((r) => (
              <tr key={r.at}><td className="muted">{when(r.at, false)}</td><td>{r.companies}</td><td>{r.signals}</td>
                <td className={r.error ? 'err-text' : 'muted'}>{r.error ? r.error.slice(0, 160) : stopLabel(r.stopped) ?? (r.companies ? 'searched' : '–')}</td></tr>
            ))}</tbody>
          </table>
        </details>
      )}
      <style>{`
.ss-status { border: 1px solid var(--line); border-left: 4px solid var(--tone); border-radius: 10px; padding: 12px 14px; display: grid; gap: 10px; background: var(--bg); }
.ss-status-head { display: flex; gap: 10px; align-items: flex-start; }
.ss-status-head b { font-size: 15px; color: var(--tone); }
.ss-status-head p { margin: 2px 0 0; font-size: 13px; }
.ss-fix { color: var(--muted); }
.ss-dot { width: 22px; height: 22px; flex: none; display: grid; place-items: center; border-radius: 50%; color: #fff; background: var(--tone); font-size: 11px; font-weight: 700; }
.ss-rows { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 6px 16px; margin: 0; }
.ss-rows dt { font-size: 11px; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); }
.ss-rows dd { margin: 0; font-size: 13px; font-weight: 500; }
.ss-recent summary { cursor: pointer; font-size: 13px; color: var(--muted); }
.ss-recent table { margin-top: 6px; font-size: 12.5px; }
`}</style>
    </div>
  );
}

function Stat({ label, value, sub, bar }: { label: string; value: string; sub?: string; bar?: string }) {
  return (
    <div style={{ border: '1px solid var(--line)', borderRadius: 10, padding: 12 }}>
      <div className="muted" style={{ fontSize: 12 }}>{label}</div>
      <div style={{ fontSize: 20, fontWeight: 700, margin: '2px 0' }}>{value}</div>
      {bar && <div style={{ height: 6, borderRadius: 3, background: 'var(--line)', overflow: 'hidden' }}><div style={{ width: bar, height: '100%', background: '#0d9488' }} /></div>}
      {sub && <div className="muted" style={{ fontSize: 12 }}>{sub}</div>}
    </div>
  );
}
