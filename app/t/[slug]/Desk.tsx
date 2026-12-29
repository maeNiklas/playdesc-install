'use client';

import { ActivityList } from '../../components/ActivityList';
import { LinkedInFinder } from '../../components/LinkedInFinder';
import { LinkedInOutreach } from '../../components/LinkedInOutreach';
import { PrecontactBrief } from '../../components/PrecontactBrief';
import { SignalBody } from '../../components/SignalBody';
import { ContactEmailField } from '../../components/ContactEmailField';
import { ClayPeople } from '../../components/ClayPeople';
import { ContactLinkedInField } from '../../components/ContactLinkedInField';
import { BlockedIcon } from '../../components/BlockedIcon';
import { QuarantineButton } from '../../components/QuarantineButton';
import { useRouter } from 'next/navigation';
import { Fragment, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import {
  ago, buildGroups, colorFor, DAY, HEAT_COLOR, HEAT_LABEL, heat, isActive, recencyFactor, SOURCE_LABELS, STATUS_LABELS,
  TYPE_COLOR, TYPE_LABELS, type DeskCompany, type DeskEvent, type Group, type Heat,
} from '@/lib/desk';
import { EMAIL_LANGUAGES, MAX_DAYS_BETWEEN, MAX_SEQUENCE_STEPS, type EmailDefaults, type EmailInstruction } from '@/lib/email-prefs';
import { FIT_COLOR, FIT_LABEL, FitRing } from '../../components/FitRing';
import { DEFAULT_HOURS, dayOffName, followUpTime, hhmm, hoursLabel, isWorkingTime, nextSendTime, sequenceTimes, type SendHours } from '@/lib/work-hours';
import { passesSensitivity, SENSITIVITY, type SensitivityLevel } from '@/lib/sensitivity';
import { MessageFocus } from '../../components/MessageFocus';
import { ResearchNote, shareResearch, type ResearchInfo } from '../../components/ResearchNote';
import { CompanyNotes, HyperfocusButton } from '../../components/Hyperfocus';
import { unfollowCompany } from './companies/sourcing-actions';
import { cancelScheduledEmail, deleteEmailInstruction, draftEmail, openInCrm, scheduleDraftEmail, setCompanyHandled, sendDraftEmail, sendSequence, setEventStatus, sendToSlack, type DraftedEmail } from './actions';

type View = 'active' | 'hot' | 'handled';
type MailboxRef = { id: string; address: string; isDefault: boolean };
export type ScheduledRef = { id: string; contact_id: string | null; step: number | null; subject: string; send_at: string; user_email: string };
/** Samma regel som servern: dag N kl 08:30 svensk tid räknat från första utskicket, aldrig på helg. */
const dayToDate = (days: number, h: SendHours) => followUpTime(days, nextSendTime(new Date(), h), h);
/** Varför mejlet väntar: stoppdag eller utanför tiderna. */
const waitReason = (h: SendHours) => { const d = dayOffName(h.off); return d ? `Today is a day off (${d})` : 'Outside working hours'; };
const fmtWhen = (d: Date | string) => new Date(d).toLocaleString('en-GB', { timeZone: 'Europe/Stockholm', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const VIEW_TITLE: Record<View, string> = { active: 'Opportunity Desk', hot: 'Hot companies', handled: 'Handled' };

const Avatar = ({ name }: { name: string }) => (
  <span className="av" style={{ background: colorFor(name) }}>{(name || '?').trim().charAt(0).toUpperCase()}</span>
);
const TypeChip = ({ t }: { t: string }) => (
  <span className={`chip c-${t in TYPE_LABELS ? t : 'other'}`}>{TYPE_LABELS[t as keyof typeof TYPE_LABELS] ?? 'Other'}</span>
);

export function Desk({ slug, view, me, companies, events: initial, crmLabel, aiEnabled, linkedinEnabled = false, clayEnabled = false, slackEnabled = false, emailDefaults, mailboxes, instructions, scheduled, sensitivity, hours = DEFAULT_HOURS }: {
  hours?: SendHours; slug: string; view: View; me: string; companies: DeskCompany[]; events: DeskEvent[]; crmLabel: string | null; aiEnabled: boolean; linkedinEnabled?: boolean; clayEnabled?: boolean; slackEnabled?: boolean; emailDefaults: EmailDefaults; mailboxes: MailboxRef[]; instructions: EmailInstruction[]; scheduled: ScheduledRef[]; sensitivity: SensitivityLevel;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [events, setEvents] = useState(initial);
  useEffect(() => setEvents(initial), [initial]);
  const [owner, setOwner] = useState('');
  const [type, setType] = useState('');
  const [sort, setSort] = useState<'score' | 'icp' | 'latest' | 'name'>('score');
  const [q, setQ] = useState('');
  const [focusOnly, setFocusOnly] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState('');
  const now = useMemo(() => Date.now(), [events]);

  const [showBelow, setShowBelow] = useState(true);
  // Alla bolag med aktiva signaler finns i desken. Känsligheten (Settings → ICP & fit) avgör bara om bolaget
  // ligger i huvudlistan eller i sektionen "Below your sensitivity" längst ned – inget göms helt.
  const groups = useMemo(() => buildGroups(companies, events, now), [companies, events, now]);
  const belowReason = useMemo(() => {
    const m = new Map<string, string>();
    if (view === 'handled' || sensitivity === 5) return m;
    for (const g of groups) {
      if (!g.active.length || g.active.some((e) => passesSensitivity(e, g.c, sensitivity))) continue;
      m.set(g.c.id, SENSITIVITY[sensitivity].hideDisqualified && g.c.fit_disqualified ? 'Disqualified by ICP' : 'Weak signal');
    }
    return m;
  }, [groups, sensitivity, view]);
  const owners = useMemo(() => [...new Set(companies.map((c) => c.owner_email).filter(Boolean) as string[])].sort(), [companies]);

  const rows = useMemo(() => {
    let r = groups.filter((g) => !owner || g.c.owner_email === owner);
    r = r.filter((g) => (view === 'handled' ? g.all.length > g.active.length : g.active.length > 0));
    if (view === 'hot') r = r.filter((g) => g.score >= 12);
    const list = (g: Group) => (view === 'handled' ? g.all.filter((e) => !g.active.includes(e)) : g.active);
    if (focusOnly) r = r.filter((g) => g.c.hyperfocus_at);
    if (type) r = r.filter((g) => list(g).some((e) => e.type === type));
    if (q) {
      const s = q.toLowerCase();
      r = r.filter((g) => (g.c.name + ' ' + (g.c.domain ?? '') + ' ' + g.all.map((e) => e.title + ' ' + (e.summary ?? '')).join(' ')).toLowerCase().includes(s));
    }
    const sorters = {
      score: (a: Group, b: Group) => b.score - a.score,
      icp: (a: Group, b: Group) => (b.c.fit_score ?? -1) - (a.c.fit_score ?? -1) || b.score - a.score,
      latest: (a: Group, b: Group) => +new Date(b.all[0].occurred_at) - +new Date(a.all[0].occurred_at),
      name: (a: Group, b: Group) => a.c.name.localeCompare(b.c.name),
    };
    return r.map((g) => ({ g, list: list(g) })).sort((a, b) => sorters[sort](a.g, b.g));
  }, [groups, owner, view, type, q, sort, focusOnly]);
  const mainRows = useMemo(() => rows.filter((r) => !belowReason.has(r.g.c.id)), [rows, belowReason]);
  const belowRows = useMemo(() => rows.filter((r) => belowReason.has(r.g.c.id)), [rows, belowReason]);

  const typesInView = useMemo(() => [...new Set(mainRows.flatMap((r) => r.list.map((e) => e.type)))], [mainRows]);
  const selectedGroup = selected ? groups.find((g) => g.c.id === selected) ?? null : null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelected(null);
      if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test((document.activeElement as HTMLElement)?.tagName)) {
        e.preventDefault();
        document.getElementById('desk-search')?.focus();
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  // Klick utanför panelen stänger den (klick på en annan rad/kort/prick byter i stället bolag).
  useEffect(() => {
    if (!selected) return;
    const onDown = (ev: PointerEvent) => {
      const t = ev.target as HTMLElement | null;
      if (!t || !t.isConnected || t.closest('.drawer, .grid tbody tr, .opp, .dotg, .banner')) return;
      setSelected(null);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [selected]);

  function act(e: DeskEvent, status: string) {
    const at = new Date().toISOString();
    setEvents((evs) => evs.map((x) => (x.id === e.id ? { ...x, status, handled_at: status === 'new' ? null : at,
      snoozed_until: status === 'snoozed' ? new Date(Date.now() + 7 * DAY).toISOString() : null } : x)));
    startTransition(async () => {
      const res = await setEventStatus(slug, e.id, status);
      if (res?.error) setError('Could not save: ' + res.error);
      else if (res?.crm_error) setError(`Saved, but could not log to ${crmLabel}: ${res.crm_error}`);
      router.refresh();
    });
  }

  /** Sluta följa bolaget: det lämnar desken och Signal Sourcing och hamnar i "Not followed" under Companies. */
  function unfollow(g: Group) {
    if (!confirm(`Stop following ${g.c.name}?\n\nIt is removed from Signal Sourcing, its signals leave Opportunity Desk, and it is listed under Companies → Not followed, where you can follow it again or delete it.`)) return;
    const ids = new Set(g.active.map((e) => e.id));
    const at = new Date().toISOString();
    setEvents((evs) => evs.map((x) => (ids.has(x.id) ? { ...x, status: 'dismissed', handled_at: at, snoozed_until: null } : x)));
    if (selected === g.c.id) setSelected(null);
    startTransition(async () => {
      const res = await unfollowCompany(slug, g.c.id);
      if (res.error) setError('Could not stop following: ' + res.error);
      router.refresh();
    });
  }

  /** Hela opportunityn: alla aktiva signaler för bolaget markeras som hanterade. */
  function handleAll(g: Group) {
    const ids = g.active.map((e) => e.id);
    if (!ids.length) return;
    const at = new Date().toISOString();
    setEvents((evs) => evs.map((x) => (ids.includes(x.id) ? { ...x, status: 'handled', handled_at: at, snoozed_until: null } : x)));
    if (selected === g.c.id) setSelected(null);
    startTransition(async () => {
      const res = await setCompanyHandled(slug, g.c.id, ids);
      if ('error' in res && res.error) setError('Could not save: ' + res.error);
      router.refresh();
    });
  }

  return (
    <div className="main">
      <div className="topbar">
        <div className="crumb"><span className="av" style={{ background: 'var(--accent)' }}>O</span>{VIEW_TITLE[view]}</div>
      </div>
      {error && <div className="banner err" onClick={() => setError('')}>{error}</div>}
      <div className="viewbar">
        <div className="left">
          <label className="pill" htmlFor="desk-search"><span className="faint">⌕</span>
            <input id="desk-search" type="search" placeholder="Search companies or signals" value={q} onChange={(e) => setQ(e.target.value)} /></label>
          <label className="pill" htmlFor="f-owner"><span className="faint">Owner</span>
            <select id="f-owner" value={owner} onChange={(e) => setOwner(e.target.value)}>
              <option value="">All</option>
              {owners.map((o) => <option key={o} value={o}>{o === me ? `${o} (you)` : o}</option>)}
            </select></label>
          <button type="button" className={`pill hf-pill${focusOnly ? ' on' : ''}`} aria-pressed={focusOnly} onClick={() => setFocusOnly(!focusOnly)}>★ Hyperfocus</button>
          <label className="pill" htmlFor="f-type"><span className="faint">Type</span>
            <select id="f-type" value={type} onChange={(e) => setType(e.target.value)}>
              <option value="">All</option>
              {Object.entries(TYPE_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select></label>
          <label className="pill" htmlFor="f-sort"><span className="faint">Sorted by</span>
            <select id="f-sort" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
              <option value="score">Score</option><option value="icp">ICP fit</option><option value="latest">Latest signal</option><option value="name">Company name</option>
            </select></label>
        </div>
        {view !== 'handled' && belowRows.length > 0 && (
          <div className="sens-note">
            {belowRows.length} compan{belowRows.length > 1 ? 'ies' : 'y'} below sensitivity <b>{SENSITIVITY[sensitivity].label}</b> listed at the bottom.{' '}
            <button className="linkbtn" onClick={() => setShowBelow(!showBelow)}>{showBelow ? 'Collapse' : 'Show'}</button>
          </div>
        )}
      </div>

      <div className="tablewrap">
        {view !== 'handled' && mainRows.length > 0 && <Insights rows={mainRows.map((r) => r.g)} now={now} open={setSelected} types={typesInView} />}
        <table className="grid">
          <thead><tr>
            <th style={{ minWidth: 220 }}>Company</th><th>Latest signal</th><th>Signal types</th><th>Pulse 21 d</th>
            <th className="num">Score</th><th>ICP fit</th><th>Heat</th><th>Domain</th><th>Contact</th><th>Owner</th><th className="num">Signals</th><th>Last activity</th><th aria-label="Actions" />
          </tr></thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={12} className="empty">
                {view === 'handled' ? 'No handled signals yet.' : 'No signals here yet. Signals arrive from connected systems via webhook (Clay & API) or MCP.'}
              </td></tr>
            )}
            {[...mainRows, ...(showBelow ? belowRows : [])].map(({ g, list }, idx) => {
              const below = belowReason.get(g.c.id);
              const latest = list[0] ?? g.all[0];
              const types = [...new Set(list.map((e) => e.type))];
              const h = heat(g.score);
              const contact = g.c.contacts?.[0];
              const firstBelow = below && idx === mainRows.length;
              return (
                <Fragment key={g.c.id}>
                {firstBelow && (
                  <tr className="below-head"><td colSpan={13}>Below your sensitivity ({SENSITIVITY[sensitivity].label}) – weaker signals or disqualified companies. Change it under Settings → ICP &amp; fit.</td></tr>
                )}
                <tr className={`${selected === g.c.id ? 'sel' : ''}${below ? ' below' : ''}`} tabIndex={0}
                  onClick={() => setSelected(g.c.id)} onKeyDown={(e) => e.key === 'Enter' && setSelected(g.c.id)}>
                  <td><div className="co"><Avatar name={g.c.name} />{g.c.hyperfocus_at && <span className="hf-mark" title="Hyperfocus">★</span>}{g.c.quarantined_at && <span title={`In quarantine – do not contact: ${g.c.quarantine_reason ?? ''}`}>⛔</span>}{g.c.name}{below && <span className="chip below-chip">{below}</span>}</div></td>
                  <td title={latest.title}>{latest.title}</td>
                  <td>{types.slice(0, 3).map((t) => <TypeChip key={t} t={t} />)}{types.length > 3 && <span className="muted">+{types.length - 3}</span>}</td>
                  <td className="pulse-cell"><MiniPulse evs={list} now={now} /></td>
                  <td className="num">{g.score.toFixed(1)}</td>
                  <td><IcpPill c={g.c} /></td>
                  <td><span className="heat"><span className={`dot ${h}`} />{HEAT_LABEL[h]}</span></td>
                  <td>{g.c.domain ? <a href={`https://${g.c.domain}`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>{g.c.domain}</a> : <span className="muted">–</span>}</td>
                  <td>{contact ? `${contact.full_name}${contact.title ? ' · ' + contact.title : ''}` : <span className="muted">–</span>}</td>
                  <td>{g.c.owner_email ? g.c.owner_email.split('@')[0] : <span className="muted">–</span>}</td>
                  <td className="num">{list.length}</td>
                  <td className="muted">{ago(latest.occurred_at, now)}</td>
                  <td className="row-act">{g.active.length > 0 && (
                    <button className="btn sm" title={`Mark all ${g.active.length} active signal${g.active.length === 1 ? '' : 's'} at ${g.c.name} as handled`}
                      onClick={(ev) => { ev.stopPropagation(); handleAll(g); }}>✓ Handled</button>
                  )}</td>
                </tr>
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="footer">{rows.length} companies · {rows.reduce((s, r) => s + r.list.length, 0)} signals{belowRows.length ? ` · ${belowRows.length} below sensitivity` : ''}</div>

      {selectedGroup && <Drawer key={selectedGroup.c.id} g={selectedGroup} now={now} slug={slug} crmLabel={crmLabel} aiEnabled={aiEnabled} linkedinEnabled={linkedinEnabled} clayEnabled={clayEnabled} slackEnabled={slackEnabled} emailDefaults={emailDefaults} mailboxes={mailboxes} instructions={instructions} scheduled={scheduled} hours={hours}
        onClose={() => setSelected(null)} onAct={act} onHandleAll={() => handleAll(selectedGroup)} onUnfollow={() => unfollow(selectedGroup)} onError={setError} />}
    </div>
  );
}

/** ICP-matchningen som en liten etikett: betyg och procent, i betygets färg. */
function IcpPill({ c }: { c: DeskCompany }) {
  if (c.fit_disqualified) return <span className="icp-pill" style={{ ['--fit' as string]: '#dc2626' }} title={c.fit_summary ?? 'Disqualified by your ICP criteria'}>✕ Disq.</span>;
  if (!c.fit_grade || c.fit_score == null) return <span className="icp-pill none" title="ICP fit not evaluated yet – open the company page to evaluate">Not rated</span>;
  return (
    <span className="icp-pill" style={{ ['--fit' as string]: FIT_COLOR[c.fit_grade] ?? '#64748b' }} title={`${FIT_LABEL[c.fit_grade] ?? 'ICP fit'}${c.fit_summary ? ` – ${c.fit_summary}` : ''}`}>
      <b>{c.fit_grade}</b>{Math.round(c.fit_score)}%
    </span>
  );
}

function ScoreRing({ score, h }: { score: number; h: Heat }) {
  const r = 26, c = 2 * Math.PI * r;
  const [offset, setOffset] = useState(c);
  useEffect(() => { const id = requestAnimationFrame(() => setOffset(c * (1 - Math.min(score / 20, 1)))); return () => cancelAnimationFrame(id); }, [score, c]);
  return (
    <svg className="ring" width={64} height={64} viewBox="0 0 64 64" role="img" aria-label={`Score ${score.toFixed(1)}`}>
      <circle cx={32} cy={32} r={r} fill="none" stroke="var(--line)" strokeWidth={6} />
      <circle className="arc" cx={32} cy={32} r={r} fill="none" stroke={HEAT_COLOR[h]} strokeWidth={6} strokeLinecap="round"
        strokeDasharray={c} strokeDashoffset={offset} transform="rotate(-90 32 32)" />
      <text x={32} y={33} textAnchor="middle">{score.toFixed(1)}</text>
      <text className="lbl" x={32} y={44} textAnchor="middle">score</text>
    </svg>
  );
}

function MiniPulse({ evs, now }: { evs: DeskEvent[]; now: number }) {
  const W = 126, H = 22, days = 21;
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      <line x1={0} y1={H - 1} x2={W} y2={H - 1} stroke="var(--line)" />
      {evs.map((e) => {
        const age = (now - new Date(e.occurred_at).getTime()) / DAY;
        if (age > days || age < 0) return null;
        const x = W - 3 - (age / days) * (W - 6), h = 4 + (Number(e.base_score) || 2) * 1.8;
        return <rect key={e.id} x={x - 2} y={H - 1 - h} width={4} height={h} rx={1.5} fill={TYPE_COLOR[e.type] ?? '#94a3b8'}
          opacity={(0.35 + 0.65 * recencyFactor(new Date(e.occurred_at), new Date(now))).toFixed(2)} />;
      })}
    </svg>
  );
}

function Insights({ rows, now, open, types }: { rows: Group[]; now: number; open: (id: string) => void; types: string[] }) {
  const top = [...rows].sort((a, b) => b.score - a.score).slice(0, 3);
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(900);
  const [tip, setTip] = useState<null | { x: number; y: number; g: Group; e: DeskEvent }>(null);
  useEffect(() => {
    if (!wrap.current) return;
    const ro = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    ro.observe(wrap.current);
    return () => ro.disconnect();
  }, []);

  const span = 30;
  const dots = rows.flatMap((g) => g.active.map((e) => ({ g, e }))).filter(({ e }) => now - new Date(e.occurred_at).getTime() <= span * DAY);
  const lanes = Object.keys(TYPE_LABELS).filter((t) => dots.some((d) => d.e.type === t));
  const W = Math.max(520, width), labelW = 120, laneH = 30, top0 = 8, H = top0 + lanes.length * laneH + 22;
  const xOf = (iso: string) => labelW + 10 + (1 - Math.min((now - new Date(iso).getTime()) / DAY, span) / span) * (W - labelW - 24);

  return (
    <div className="insights">
      <div className="ins-head"><h2>Top opportunities right now</h2><span className="muted">Score weighs signal strength, recency and number of distinct signals</span></div>
      <div className="opps">
        {top.map((g, i) => {
          const h = heat(g.score), lead = g.active[0];
          const wk = g.active.filter((e) => now - new Date(e.occurred_at).getTime() < 7 * DAY).length;
          return (
            <button key={g.c.id} className={`opp ${h}`} style={{ ['--heat' as string]: HEAT_COLOR[h] }} onClick={() => open(g.c.id)}>
              <span className="rank">#{i + 1}</span>
              <ScoreRing score={g.score} h={h} />
              <div>
                <div className="name">{g.c.hyperfocus_at && <span className="hf-mark" title="Hyperfocus" style={{ marginRight: 4 }}>★</span>}{g.c.quarantined_at && <span title={`In quarantine – do not contact: ${g.c.quarantine_reason ?? ''}`} style={{ marginRight: 4 }}>⛔</span>}{g.c.name}</div>
                <div className="why">{lead.title}</div>
                <div className="foot">
                  <IcpPill c={g.c} />
                  {[...new Set(g.active.map((e) => e.type))].slice(0, 2).map((t) => <TypeChip key={t} t={t} />)}
                  {wk ? <span className="mom">↑ {wk} new this week</span> : <span className="muted">{ago(lead.occurred_at, now)}</span>}
                </div>
              </div>
            </button>
          );
        })}
      </div>
      <div className="lane-wrap" ref={wrap}>
        <div className="ins-head" style={{ marginBottom: 6 }}>
          <h2>Signal flow · 30 days</h2>
          <span className="muted">{dots.length} signals · bigger dot = stronger signal · pulsing = last 3 days</span>
        </div>
        {lanes.length === 0 ? <div className="muted">No signals in the last 30 days.</div> : (
          <svg viewBox={`0 0 ${W} ${H}`} height={H} role="img" aria-label="Signals in the last 30 days by type">
            {[0, 1, 2, 3, 4].map((w) => {
              const x = xOf(new Date(now - w * 7 * DAY).toISOString());
              return (
                <g key={w}>
                  <line x1={x} y1={top0 - 4} x2={x} y2={H - 18} stroke="var(--line)" strokeDasharray={w ? '2 4' : undefined} />
                  <text x={x} y={H - 4} textAnchor={w ? 'middle' : 'end'} fill="var(--muted)" fontSize={11}>{w ? `${w} wk ago` : 'today'}</text>
                </g>
              );
            })}
            {lanes.map((t, i) => {
              const y = top0 + i * laneH + laneH / 2;
              return (
                <g key={t}>
                  <text x={0} y={y + 4} fill="var(--muted)" fontSize={12}>{TYPE_LABELS[t as keyof typeof TYPE_LABELS]}</text>
                  <line x1={labelW} y1={y} x2={W - 8} y2={y} stroke="var(--line)" />
                  {dots.filter((d) => d.e.type === t).sort((a, b) => b.e.base_score - a.e.base_score).map(({ g, e }) => {
                    const cx = xOf(e.occurred_at), rad = 3 + (Number(e.base_score) || 2) * 0.85;
                    const fresh = now - new Date(e.occurred_at).getTime() < 3 * DAY;
                    return (
                      <g key={e.id} className="dotg" tabIndex={0} onClick={() => { setTip(null); open(g.c.id); }}
                        onKeyDown={(ev) => ev.key === 'Enter' && open(g.c.id)}
                        onMouseMove={(ev) => setTip({ x: ev.clientX, y: ev.clientY, g, e })} onMouseLeave={() => setTip(null)}>
                        {fresh && <circle className="pulse" cx={cx} cy={y} r={rad} fill="none" stroke={TYPE_COLOR[t]} strokeWidth={2} />}
                        <circle className="d" cx={cx} cy={y} r={rad} fill={TYPE_COLOR[t]} stroke="var(--bg)" strokeWidth={1.5}
                          fillOpacity={(0.45 + 0.55 * recencyFactor(new Date(e.occurred_at), new Date(now))).toFixed(2)} />
                      </g>
                    );
                  })}
                </g>
              );
            })}
          </svg>
        )}
        {lanes.length > 0 && (
          <div className="legend">{types.map((t) => <span key={t}><i style={{ background: TYPE_COLOR[t] }} />{TYPE_LABELS[t as keyof typeof TYPE_LABELS]}</span>)}</div>
        )}
      </div>
      {tip && (
        <div className="tip" style={{ left: Math.min(tip.x + 14, innerWidth - 300), top: tip.y + 14 }}>
          <b>{tip.g.c.name}</b>{tip.e.title}
          <div style={{ opacity: 0.7, marginTop: 2 }}>{TYPE_LABELS[tip.e.type]} · {ago(tip.e.occurred_at, now)}</div>
        </div>
      )}
    </div>
  );
}

function Drawer({ g, now, slug, crmLabel, aiEnabled, linkedinEnabled, clayEnabled, slackEnabled, emailDefaults, mailboxes, instructions, scheduled, hours, onClose, onAct, onHandleAll, onUnfollow, onError: reportError }: {
  onHandleAll: () => void; onUnfollow: () => void;
  hours: SendHours; g: Group; now: number; slug: string; crmLabel: string | null; aiEnabled: boolean; linkedinEnabled: boolean; clayEnabled: boolean; slackEnabled: boolean; emailDefaults: EmailDefaults; mailboxes: MailboxRef[]; instructions: EmailInstruction[]; scheduled: ScheduledRef[];
  onClose: () => void; onAct: (e: DeskEvent, s: string) => void; onError: (m: string) => void;
}) {
  const h = heat(g.score);
  const c = g.c;
  const router = useRouter();
  // Felet visas även vid meddelandet – listans felrad ligger bakom det stora lagret.
  const [localErr, setLocalErr] = useState('');
  const onError = (m: string) => { setLocalErr(m); reportError(m); };
  const [stepIdx, setStepIdx] = useState(0);
  const [draftVersion, setDraftVersion] = useState(0);
  const [crmBusy, setCrmBusy] = useState(false);
  const [drafts, setDrafts] = useState<DraftedEmail[] | null>(null);
  const [draftBusy, setDraftBusy] = useState(false);
  const [research, setResearch] = useState<ResearchInfo | null>(null);
  const [copied, setCopied] = useState<number | null>(null);
  const draftIdx = drafts ? Math.min(stepIdx, drafts.length - 1) : 0;
  const draft = drafts?.[draftIdx] ?? null;
  const contacts = c.contacts ?? [];
  const latestPersonal = g.all.find((e) => e.contact_id && contacts.some((p) => p.id === e.contact_id))?.contact_id;
  const [contactId, setContactId] = useState<string>(latestPersonal ?? contacts.find((p) => p.email)?.id ?? contacts[0]?.id ?? '');
  const person = contacts.find((p) => p.id === contactId) ?? null;
  const noEmail = !person?.email;
  const [lang, setLang] = useState('');
  const [steps, setSteps] = useState('');
  const [remember, setRemember] = useState(false);
  const [days, setDays] = useState(String(emailDefaults.daysBetween));
  const [change, setChange] = useState('');
  const [saveScope, setSaveScope] = useState<'none' | 'customer' | 'person'>('customer');
  const [savedNote, setSavedNote] = useState('');
  const relevant = instructions.filter((i) => !i.contact_id || i.contact_id === contactId);
  async function removeInstruction(id: string) {
    const res = await deleteEmailInstruction(slug, id);
    if ('error' in res && res.error) return onError(res.error);
    router.refresh();
  }
  const effLang = person?.email_language ?? emailDefaults.language;
  const effSteps = person?.email_sequence_steps ?? emailDefaults.steps;
  const origin = (v: unknown) => (v ? 'set for this person' : 'default');
  const [sending, setSending] = useState<number | null>(null);
  const [fromId, setFromId] = useState(mailboxes.find((m) => m.isDefault)?.id ?? mailboxes[0]?.id ?? '');
  const from = mailboxes.find((m) => m.id === fromId) ?? null;
  const mailbox = from?.address ?? null;
  const [sentSteps, setSentSteps] = useState<Record<number, string>>({});
  async function send(e: DraftedEmail, i: number) {
    if (!person?.email) return onError('This person has no email address.');
    const later = !isWorkingTime(new Date(), hours);
    if (!window.confirm(later
      ? `${waitReason(hours)}. Emails go out ${hoursLabel(hours)}.\n\nEmail ${e.step} to ${person.full_name} <${person.email}> will be sent automatically from ${mailbox} on ${fmtWhen(nextSendTime(new Date(), hours))}.`
      : `Send email ${e.step} to ${person.full_name} <${person.email}> from ${mailbox}?`)) return;
    setSending(i);
    const res = await sendDraftEmail(slug, { companyId: c.id, contactId: person.id, subject: e.subject, body: e.body, markEmailed: e.step === 1, mailboxId: fromId || null });
    setSending(null);
    if ('error' in res && res.error) return onError(res.error);
    setSentSteps({ ...sentSteps, [i]: (res as any).scheduled ? `Queued for ${fmtWhen((res as any).send_at)}` : `Sent ${new Date().toLocaleTimeString('en-GB', { timeZone: 'Europe/Stockholm', hour: '2-digit', minute: '2-digit' })}` });
    router.refresh();
  }
  async function schedule(e: DraftedEmail, i: number) {
    if (!person?.email) return onError('This person has no email address.');
    const when = fmtWhen(dayToDate(e.send_after_days, hours));
    if (!window.confirm(`Schedule email ${e.step} to ${person.full_name} <${person.email}> from ${mailbox}?\n\nIt will be sent automatically on ${when}.`)) return;
    setSending(i);
    const res = await scheduleDraftEmail(slug, { companyId: c.id, contactId: person.id, subject: e.subject, body: e.body, mailboxId: fromId || null, days: e.send_after_days, step: e.step });
    setSending(null);
    if ('error' in res && res.error) return onError(res.error);
    setSentSteps({ ...sentSteps, [i]: `Scheduled ${fmtWhen((res as any).send_at)}` });
    router.refresh();
  }
  async function sendAll() {
    if (!drafts || !person?.email) return;
    const firstWhen = isWorkingTime(new Date(), hours) ? 'now' : fmtWhen(nextSendTime(new Date(), hours));
    const order = [...drafts].sort((a, b) => a.send_after_days - b.send_after_days);
    const times = sequenceTimes(order.slice(1).map((e) => Math.max(1, e.send_after_days - order[0].send_after_days)), nextSendTime(new Date(), hours), hours);
    const plan = order.map((e, i) => `Email ${e.step}: ${i === 0 ? firstWhen : fmtWhen(times[i - 1])}`).join('\n');
    if (!window.confirm(`${firstWhen === 'now' ? 'Send' : 'Queue'} the sequence to ${person.full_name} <${person.email}> from ${mailbox}?\n\n${plan}\n\nEmails only go out ${hoursLabel(hours)}. Follow-ups are sent automatically – cancel them here if ${person.full_name.split(' ')[0]} replies.`)) return;
    setSending(-1);
    const res = await sendSequence(slug, { companyId: c.id, contactId: person.id, mailboxId: fromId || null, emails: drafts });
    setSending(null);
    if ('error' in res && res.error) return onError(res.error);
    const marks: Record<number, string> = {};
    const out = ((res as any).scheduled ?? []) as { step: number; send_at: string }[];
    drafts.forEach((e, i) => {
      const at = out.find((o) => o.step === e.step)?.send_at;
      marks[i] = i === 0 && !(res as any).firstQueued ? 'Sent now' : at ? `${i === 0 ? 'Queued for' : 'Scheduled'} ${fmtWhen(at)}` : 'Scheduled';
    });
    setSentSteps(marks);
    router.refresh();
  }
  const pending = scheduled.filter((s) => s.contact_id && s.contact_id === person?.id);
  async function cancel(id: string) {
    if (!window.confirm('Cancel this scheduled email?')) return;
    const res = await cancelScheduledEmail(slug, id);
    if ('error' in res && res.error) return onError(res.error);
    router.refresh();
  }
  async function toCrm() {
    setCrmBusy(true);
    const res = await openInCrm(slug, c.id);
    setCrmBusy(false);
    if (res.error) return onError(res.error);
    if (res.url) window.open(res.url, '_blank', 'noopener');
    router.refresh();
  }
  async function makeDraft(withChange = false) {
    if (noEmail) return onError(person ? `${person.full_name} has no email address – add one before writing an email.` : 'Choose a person with an email address first.');
    if (withChange && !change.trim()) return onError('Write what should change first.');
    setDraftBusy(true); setSavedNote(''); setLocalErr('');
    const res = await draftEmail(slug, c.id, {
      contactId: contactId || null, language: lang || undefined, steps: steps ? Number(steps) : undefined, daysBetween: Number(days) || undefined, remember,
      ...(withChange && drafts ? { instruction: change, saveInstruction: saveScope, previous: drafts } : {}),
    });
    setDraftBusy(false);
    if ('error' in res && res.error) return onError(res.error);
    if ('emails' in res && res.emails) {
      setDrafts(res.emails); setSentSteps({}); setDraftVersion((v) => v + 1); if (!withChange) setStepIdx(0);
      setResearch((res as any).research ?? null); shareResearch((res as any).research, c.id);
      if (withChange) {
        setChange('');
        const r = res as any;
        if (r.savedInstruction) setSavedNote(r.duplicateRule
          ? `Already a saved rule: “${r.savedRule}”`
          : `Saved ${saveScope === 'person' ? `for ${person?.full_name}` : 'for all future emails'}: “${r.savedRule}”`);
      }
      if (res.remembered) { setRemember(false); setLang(''); setSteps(''); }
      if (res.remembered || res.savedInstruction) router.refresh();
    }
  }
  function setDay(i: number, v: string) {
    const n = Math.max(0, Math.min(365, Number(v) || 0));
    if (drafts) setDrafts(drafts.map((d, j) => (j === i ? { ...d, send_after_days: n } : d)));
  }
  const asText = (e: DraftedEmail) => `${e.subject ? `Subject: ${e.subject}\n\n` : ''}${e.body}`;
  async function copy(text: string, i: number) {
    try { await navigator.clipboard.writeText(text); setCopied(i); setTimeout(() => setCopied(null), 1500); } catch {}
  }
  const lead = g.active[0] ?? g.all[0];
  const activeTypes = [...new Set(g.active.map((e) => e.type))];
  const thisWeek = g.active.filter((e) => now - new Date(e.occurred_at).getTime() < 7 * DAY).length;
  const personalIds = new Set(g.all.map((e) => e.contact_id).filter(Boolean) as string[]);
  const composerRef = useRef<HTMLDivElement>(null);
  const [liFor, setLiFor] = useState<string | null>(null);
  function writeTo(id: string) {
    setContactId(id); setLang(''); setSteps('');
    composerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  const others = g.all.filter((e) => e.id !== lead?.id);
  const composer = aiEnabled && (
    <div className="draft dz-card" ref={composerRef}>
      <div className="dcard-h"><span>✦ Email sequence</span>{person && <span className="muted">to {person.full_name}</span>}</div>
      <div className="seq-opts">
        <label>To
          <select value={contactId} onChange={(e) => { setContactId(e.target.value); setLang(''); setSteps(''); }}>
            {!contactId && <option value="">Choose a person…</option>}
            {contacts.map((p) => <option key={p.id} value={p.id}>{p.email ? '' : '⚠ '}{p.full_name}{p.title ? ` – ${p.title}` : ''}{p.email ? '' : ' (no email)'}</option>)}
          </select>
        </label>
        <label>Language
          <select value={lang} onChange={(e) => setLang(e.target.value)}>
            <option value="">{effLang} ({origin(person?.email_language)})</option>
            {EMAIL_LANGUAGES.filter((l) => l !== effLang).map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
        </label>
        <label>Emails
          <select value={steps} onChange={(e) => setSteps(e.target.value)}>
            <option value="">{effSteps} ({origin(person?.email_sequence_steps)})</option>
            {Array.from({ length: MAX_SEQUENCE_STEPS }, (_, i) => i + 1).filter((k) => k !== effSteps).map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
        </label>
        <label>Days apart
          <input type="number" min={1} max={MAX_DAYS_BETWEEN} value={days} onChange={(e) => setDays(e.target.value)} disabled={Number(steps || effSteps) < 2} />
        </label>
      </div>
      {person && (lang || steps) && (
        <label className="muted" style={{ fontSize: 12, display: 'flex', gap: 6, alignItems: 'center' }}>
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Remember for {person.full_name}
        </label>
      )}
      {noEmail && (
        <div className="mail-warn" role="alert">
          <b>⚠ {person ? `${person.full_name} has no email address` : 'Choose who the email is for'}</b>
          <span>{person ? 'No email is written until the person has an email address. Add it by hand or find it with Clay:' : 'Emails are only written to a person with an email address.'}</span>
          {person && <ContactEmailField slug={slug} contactId={person.id} email={null} clay={clayEnabled} lookupStatus={person.email_lookup_status} lookupAt={person.email_lookup_at} />}
        </div>
      )}
      <div className="acts">
        <button className={drafts ? 'btn' : 'btn-primary'} onClick={() => makeDraft(false)} disabled={draftBusy || noEmail} title={noEmail ? 'Add an email address for the person first' : undefined}>{draftBusy ? (drafts ? 'Writing…' : 'Researching & writing…') : drafts ? 'Start over' : `Draft ${Number(steps || effSteps) > 1 ? 'sequence' : 'email'}`}</button>
        {drafts && <button className="btn" onClick={() => copy(drafts.map((e) => `--- Email ${e.step} (day ${e.send_after_days}) ---\n${asText(e)}`).join('\n\n'), -1)}>{copied === -1 ? 'Copied' : 'Copy all'}</button>}
        {drafts && <button className="btn" onClick={() => setDrafts(null)}>Close</button>}
      </div>
      {draftBusy && !drafts && <div className="muted" style={{ fontSize: 12 }}>Checking CRM, your mailbox, LinkedIn, the web and playdesc first (skipped if the research is less than 48 hours old) – this can take up to a minute.</div>}
      {drafts && <ResearchNote r={research} />}
      {relevant.length > 0 && (
        <details className="muted" style={{ fontSize: 12 }}>
          <summary>{relevant.length} saved writing rule{relevant.length > 1 ? 's' : ''} applied to every email</summary>
          <ul className="instr">
            {relevant.map((i) => (
              <li key={i.id}>
                <span>{i.instruction}{i.contact_id && <span className="chip c-src" style={{ marginLeft: 6 }}>{person?.full_name ?? 'this person'}</span>}</span>
                <button className="x" aria-label="Remove instruction" title="Remove" onClick={() => removeInstruction(i.id)}>×</button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {drafts && !mailbox && <div className="muted" style={{ fontSize: 12 }}>Want to send directly? <a href={`/t/${slug}/mailbox`}>Connect your Gmail or Outlook</a>.</div>}
      {drafts && mailbox && !person?.email && (
        <div className="muted" style={{ fontSize: 12, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {person ? <>{person.full_name} has no email address – add it to send directly: <ContactEmailField slug={slug} contactId={person.id} email={null} clay={clayEnabled} lookupStatus={person.email_lookup_status} lookupAt={person.email_lookup_at} /></> : 'Choose a person with an email address – or copy the text instead.'}
        </div>
      )}
      {drafts && mailboxes.length > 1 && person?.email && (
        <label className="muted" style={{ fontSize: 12, display: 'flex', gap: 6, alignItems: 'center' }}>Send from
          <select value={fromId} onChange={(e) => setFromId(e.target.value)} className="from-select">
            {mailboxes.map((m) => <option key={m.id} value={m.id}>{m.address}{m.isDefault ? ' (default)' : ''}</option>)}
          </select>
        </label>
      )}
      {pending.length > 0 && (
        <div className="sched-list">
          <div style={{ fontSize: 12, fontWeight: 600 }}>⏱ Scheduled for {person?.full_name}</div>
          {pending.map((s) => (
            <div key={s.id} className="sched-row">
              <span><b>{fmtWhen(s.send_at)}</b> · {s.step ? `Email ${s.step}: ` : ''}{s.subject}</span>
              <button className="btn" onClick={() => cancel(s.id)}>Cancel</button>
            </div>
          ))}
        </div>
      )}
      {drafts && mailbox && person?.email && drafts.length > 1 && (
        <div className="sched-bar">
          <span className="muted" style={{ fontSize: 12 }}>{isWorkingTime(new Date(), hours) ? 'Email 1 is sent now' : `${waitReason(hours)} – email 1 goes out ${fmtWhen(nextSendTime(new Date(), hours))}`}; follow-ups go out automatically at {hhmm(hours.start)} (Swedish time) on their day. Emails are only sent {hoursLabel(hours)}.</span>
          <button className="btn-primary" onClick={sendAll} disabled={sending !== null || Object.keys(sentSteps).length > 0}>{sending === -1 ? 'Sending…' : isWorkingTime(new Date(), hours) ? '✉ Send sequence' : '⏱ Queue sequence'}</button>
        </div>
      )}
      {drafts && draft && person && (() => {
        const e = draft, i = draftIdx;
        return (
          <MessageFocus slug={slug} contactId={person.id} channel="email" to={`${person.full_name}${person.email ? ` <${person.email}>` : ''}`} version={`${person.id}:${draftVersion}:${i}`} startLarge disabled={Boolean(sentSteps[i])}
            parts={[{ key: 'subject', label: 'Subject', value: e.subject, kind: 'subject' }, { key: 'body', label: 'Email', value: e.body, kind: 'text' }]}
            onChange={(k, v) => setDrafts(drafts.map((d, j) => (j === i ? { ...d, [k]: v } : d)))}
            header={drafts.length > 1 ? (
              <div className="mf-tabs" role="tablist" aria-label="Emails in the sequence">
                {drafts.map((d, j) => <button key={j} type="button" role="tab" aria-selected={j === i} className={j === i ? 'on' : ''} onClick={() => setStepIdx(j)}>Email {d.step}<small>{sentSteps[j] ? '✓' : `day ${d.send_after_days}`}</small></button>)}
                {e.step > 1 && <label className="muted" style={{ fontSize: 13, alignSelf: 'center' }}>Send on day <input className="day" type="number" min={0} max={365} value={e.send_after_days} aria-label={`Send day for email ${e.step}`} onChange={(ev) => setDay(i, ev.target.value)} style={{ width: 60 }} /></label>}
              </div>
            ) : undefined}
            actions={<div style={{ display: 'grid', gap: 12, width: '100%' }}>
          <div className="acts">
            <button className="btn" onClick={() => copy(asText(e), i)}>{copied === i ? 'Copied' : 'Copy'}</button>
            {mailbox && person?.email && (sentSteps[i]
              ? <span className="muted" style={{ fontSize: 12 }}>✓ {sentSteps[i]}</span>
              : e.send_after_days > 0 && drafts.length > 1
                ? <>
                    <button className="btn-primary" onClick={() => schedule(e, i)} disabled={sending !== null}>{sending === i ? 'Scheduling…' : `⏱ Schedule for ${fmtWhen(dayToDate(e.send_after_days, hours))}`}</button>
                    <button className="btn" onClick={() => send(e, i)} disabled={sending !== null}>{isWorkingTime(new Date(), hours) ? 'Send now instead' : `Send ${fmtWhen(nextSendTime(new Date(), hours))} instead`}</button>
                  </>
                : <button className="btn-primary" onClick={() => send(e, i)} disabled={sending !== null}>{sending === i ? 'Sending…' : isWorkingTime(new Date(), hours) ? `Send${drafts.length > 1 ? ` email ${e.step}` : ''} now` : `⏱ Send ${fmtWhen(nextSendTime(new Date(), hours))}`}</button>)}
          </div>
              {localErr && <div className="notice err" role="alert">{localErr}</div>}
        <div className="seq-change">
          <label htmlFor="seq-change">What should change?</label>
          <textarea id="seq-change" value={change} onChange={(e) => setChange(e.target.value)} rows={2}
            placeholder="e.g. Shorter, more informal, mention our case with Acme, don't use the word 'synergies'" />
          <div className="acts">
            <select value={saveScope} onChange={(e) => setSaveScope(e.target.value as typeof saveScope)} aria-label="Save instruction">
              <option value="customer">Remember for all future emails</option>
              {person && <option value="person">Remember for {person.full_name} only</option>}
              <option value="none">Just this time</option>
            </select>
            <button className="btn-primary" onClick={() => makeDraft(true)} disabled={draftBusy || !change.trim()}>{draftBusy ? 'Rewriting…' : 'Apply change'}</button>
          </div>
          {savedNote && <div className="saved-rule">✓ {savedNote}</div>}
        </div>
            </div>} />
        );
      })()}
    </div>
  );
  const facts = [c.industry, c.employees ? `${c.employees} employees` : null, c.owner_email ? `Owner ${c.owner_email.split('@')[0]}` : null].filter(Boolean);

  return (
    <aside className="drawer dz" aria-label={`Details for ${c.name}`} style={{ ['--heat' as string]: HEAT_COLOR[h] }}>
      <header className="dz-hero">
        <div className="dz-id">
          <span className="dz-logo" style={{ background: colorFor(c.name) }}>{(c.name || '?').trim().charAt(0).toUpperCase()}</span>
          <div style={{ minWidth: 0 }}>
            <h2>{c.name}{c.quarantined_at && <span className="dir-tag quar" style={{ marginLeft: 8, verticalAlign: 'middle' }} title={c.quarantine_reason ?? undefined}>⛔ Quarantine</span>}</h2>
            <div className="dz-meta">
              {c.domain && <a href={`https://${c.domain}`} target="_blank" rel="noreferrer">{c.domain} ↗</a>}
              {facts.map((f) => <span key={f as string}>{f}</span>)}
            </div>
            <div className="dz-links">
              {g.active.length > 0 && <button className="btn-primary" onClick={onHandleAll} title="Marks every active signal for this company as handled – it moves to Handled">✓ Mark as handled</button>}
              <a className="btn" href={`/t/${slug}/companies/${c.id}`}>Company page</a>
              {crmLabel && (c.crm_url
                ? <a className="btn" href={c.crm_url} target="_blank" rel="noreferrer">Open in {crmLabel} ↗</a>
                : <button className="btn" onClick={toCrm} disabled={crmBusy}>{crmBusy ? 'Creating…' : `Create in ${crmLabel}`}</button>)}
              <button className="btn" onClick={onUnfollow} title="Stop searching this company for signals – it moves to Companies → Not followed">✕ Stop following</button>
              <HyperfocusButton slug={slug} companyId={c.id} name={c.name} on={Boolean(c.hyperfocus_at)} />
              <QuarantineButton slug={slug} companyId={c.id} name={c.name} quarantined={Boolean(c.quarantined_at)} />
            </div>
          </div>
        </div>
        <div className="dz-scores">
          <div className="dz-score"><ScoreRing score={g.score} h={h} /><span className="heat"><span className={`dot ${h}`} />{HEAT_LABEL[h]}</span></div>
          <div className="dz-score">
            {c.fit_grade ? <FitRing grade={c.fit_grade} score={c.fit_score} size={64} /> : <a className="dz-nofit" href={`/t/${slug}/companies/${c.id}`}>Evaluate<br />ICP fit</a>}
            <span className="muted">ICP fit</span>
          </div>
        </div>
        <button className="x dz-close" onClick={onClose} aria-label="Close">×</button>
      </header>

      <div className="body dz-body">
        {lead && (
          <section className="dz-why">
            <div className="dz-why-top">
              <span className="dz-kicker">Why now</span>
              <TypeChip t={lead.type} />
              <span className="muted">{SOURCE_LABELS[lead.source] ?? lead.source} · {new Date(lead.occurred_at).toLocaleDateString('en-GB', { timeZone: 'Europe/Stockholm', day: 'numeric', month: 'short', year: 'numeric' })} · {ago(lead.occurred_at, now)}</span>
            </div>
            <h3>{lead.url ? <a href={lead.url} target="_blank" rel="noreferrer">{lead.title}</a> : lead.title}</h3>
            {lead.subject === 'contact' && lead.contact_id && <div className="dz-about">About <b>{contacts.find((p) => p.id === lead.contact_id)?.full_name ?? 'a person'}</b>{contacts.find((p) => p.id === lead.contact_id)?.title ? ` · ${contacts.find((p) => p.id === lead.contact_id)?.title}` : ''}</div>}
            <SignalBody summary={lead.summary} details={lead.details} />
            <div className="dz-why-foot">
              <div className="dz-stats">
                <span><b>{g.active.length}</b> active signal{g.active.length === 1 ? '' : 's'}</span>
                <span><b>{activeTypes.length}</b> type{activeTypes.length === 1 ? '' : 's'}</span>
                {thisWeek > 0 && <span className="mom">↑ {thisWeek} this week</span>}
              </div>
              <SignalActions e={lead} active={isActive(lead, now)} onAct={onAct} slug={slug} slackEnabled={slackEnabled} />
            </div>
          </section>
        )}

        {c.quarantined_at && <div className="dz-warn quar"><b>⛔ In quarantine – do not contact anyone at {c.name}.</b> {c.quarantine_reason}{c.quarantined_by ? <span style={{ opacity: .75 }}> · by {c.quarantined_by}</span> : null}</div>}
        {c.fit_disqualified && <div className="dz-warn"><b>Disqualified by your ICP criteria.</b> {c.fit_summary}</div>}

        {c.hyperfocus_at && <section className="dz-card"><h3>★ Hyperfocus notes</h3><CompanyNotes key={c.id} slug={slug} companyId={c.id} /></section>}

        {aiEnabled && <PrecontactBrief slug={slug} companyId={c.id} companyName={c.name} />}

        <div className="dz-cols">
          <div className="dz-col">
            <section className="dz-card">
              <div className="dcard-h"><span>People</span><span className="muted">{contacts.length}</span></div>
              {contacts.length ? (
                <div className="dz-people">
                  {contacts.map((p) => (
                    <Fragment key={p.id}>
                    <div className={`dz-person${aiEnabled && p.id === contactId ? ' sel' : ''}`}>
                      <span className="dz-pav" style={{ background: colorFor(p.full_name) }}>{p.full_name.trim().charAt(0).toUpperCase()}</span>
                      <div style={{ minWidth: 0 }}>
                        <div className="dz-pname">{p.full_name}<BlockedIcon reason={p.blocked_reason} />{personalIds.has(p.id) && <span className="dz-tag">in signal</span>}</div>
                        {p.title && <div className="muted dz-ptitle">{p.title}</div>}
                        <div className="dz-pcontact">
                          <ContactEmailField slug={slug} contactId={p.id} email={p.email} compact clay={clayEnabled} lookupStatus={p.email_lookup_status} lookupAt={p.email_lookup_at} />
                          {p.phone && <a href={`tel:${p.phone.replace(/\s/g, '')}`}>☎ {p.phone}</a>}
                          <ContactLinkedInField slug={slug} contactId={p.id} url={p.linkedin_url} label="in LinkedIn" clay={clayEnabled} lookupStatus={p.linkedin_lookup_status} lookupAt={p.linkedin_lookup_at} />
                        </div>
                      </div>
                      <div className="acts" style={{ flexWrap: 'nowrap' }}>
                        {linkedinEnabled && p.linkedin_url && !p.blocked_reason && <button className="btn li-toggle" title="LinkedIn connection request / message" onClick={() => setLiFor(liFor === p.id ? null : p.id)}>in</button>}
                        {aiEnabled && (p.blocked_reason
                          ? <button className="btn dz-write" disabled title={`Do not contact: ${p.blocked_reason}`}>✦ Write</button>
                          : <button className={p.id === contactId ? 'btn-primary dz-write' : 'btn dz-write'} onClick={() => writeTo(p.id)}>✦ Write</button>)}
                      </div>
                    </div>
                    {liFor === p.id && <LinkedInOutreach slug={slug} contactId={p.id} name={p.full_name} aiEnabled={aiEnabled} />}
                    </Fragment>
                  ))}
                </div>
              ) : <div className="muted">No contacts yet.</div>}
              <ClayPeople slug={slug} companyId={c.id} clay={clayEnabled} status={c.people_lookup_status} at={c.people_lookup_at} hasPeople={contacts.length > 0} />
              {linkedinEnabled && <LinkedInFinder slug={slug} companyId={c.id} />}
            </section>

            {composer}

            {c.fit_grade && c.fit_summary && !c.fit_disqualified && (
              <section className="dz-card">
                <div className="dcard-h"><span>ICP fit</span><span className="muted">{c.fit_score}% · grade {c.fit_grade}</span></div>
                <div className="muted" style={{ fontSize: 13 }}>{c.fit_summary}</div>
              </section>
            )}
          </div>

          <div className="dz-col">
            {(c.activities?.length ?? 0) > 0 && (
              <section className="dz-card">
                <div className="dcard-h"><span>Activity from your systems</span><span className="muted">{c.activities!.length}</span></div>
                <ActivityList items={c.activities!} limit={3} />
              </section>
            )}
            <section className="dz-card">
              <div className="dcard-h"><span>Signal history</span><span className="muted">{g.all.length}</span></div>
              {others.length === 0 ? <div className="muted">No other signals – see “Why now” above.</div> : (
                <ol className="dz-tl">
                  {others.map((e) => {
                    const active = isActive(e, now);
                    return (
                      <li key={e.id} className={active ? '' : 'done'} style={{ ['--tc' as string]: TYPE_COLOR[e.type] ?? '#94a3b8' }}>
                        <div className="dz-tl-top">
                          <TypeChip t={e.type} />
                          {!active && STATUS_LABELS[e.status] && <span className="chip c-funding">{STATUS_LABELS[e.status]}</span>}
                          <span className="muted">{new Date(e.occurred_at).toLocaleDateString('en-GB', { timeZone: 'Europe/Stockholm', day: 'numeric', month: 'short', year: 'numeric' })} · {SOURCE_LABELS[e.source] ?? e.source}</span>
                        </div>
                        <div className="t-title">{e.url ? <a href={e.url} target="_blank" rel="noreferrer">{e.title}</a> : e.title}</div>
                        {e.subject === 'contact' && e.contact_id && <div className="dz-about">About <b>{contacts.find((p) => p.id === e.contact_id)?.full_name ?? 'a person'}</b></div>}
                        <SignalBody summary={e.summary} details={e.details} collapsed={140} />
                        <SignalActions e={e} active={active} onAct={onAct} slug={slug} slackEnabled={slackEnabled} />
                      </li>
                    );
                  })}
                </ol>
              )}
            </section>
          </div>
        </div>
      </div>
    </aside>
  );
}

function SignalActions({ e, active, onAct, slug, slackEnabled }: { e: DeskEvent; active: boolean; onAct: (e: DeskEvent, s: string) => void; slug: string; slackEnabled: boolean }) {
  const [slack, setSlack] = useState<'idle' | 'busy' | 'sent' | string>((e as any).slack_sent_at && new Date((e as any).slack_sent_at).getTime() > 0 ? 'sent' : 'idle');
  const toSlack = async () => {
    setSlack('busy');
    const r = await sendToSlack(slug, e.id);
    setSlack(r.error ? r.error : 'sent');
  };
  return (
    <div className="dz-acts">
      {active ? (
        <>
          <button className="btn" onClick={() => onAct(e, 'handled')}>✓ Handled</button>
          <button className="btn" onClick={() => onAct(e, 'emailed')}>✉ Emailed</button>
          <button className="btn" onClick={() => onAct(e, 'called')}>☎ Called</button>
          <button className="btn" onClick={() => onAct(e, 'snoozed')}>Snooze 7 d</button>
          <button className="btn ghost" onClick={() => onAct(e, 'dismissed')}>Dismiss</button>
        </>
      ) : <button className="btn" onClick={() => onAct(e, 'new')}>Restore</button>}
      {slackEnabled && (
        <button className="btn ghost" disabled={slack === 'busy'} onClick={toSlack} title={slack !== 'idle' && slack !== 'busy' && slack !== 'sent' ? slack : 'Post this signal in your Slack channel'}>
          {slack === 'busy' ? 'Sending…' : slack === 'sent' ? '✓ Sent to Slack · again' : slack === 'idle' ? '# Send to Slack' : '⚠ Slack failed – retry'}
        </button>
      )}
    </div>
  );
}
