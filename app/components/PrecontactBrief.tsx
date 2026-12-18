'use client';

import { useEffect, useState } from 'react';
import { Layer } from './Layer';
import { getLatestBrief, runBrief } from '../t/[slug]/brief-actions';
import type { Brief } from '@/lib/precontact';

const VERDICT = {
  go: { label: 'Good to go', cls: 'go' },
  caution: { label: 'Be careful', cls: 'caution' },
  stop: { label: 'Hold off', cls: 'stop' },
} as const;
const STATUS = { ok: '✓', empty: '–', not_connected: '○', error: '!' } as const;

function List({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <div className="pcb-sec">
      <h4>{title}</h4>
      <ul>{items.map((s, i) => <li key={i}>{s}</li>)}</ul>
    </div>
  );
}

/** "Before you reach out": kollar CRM, din inkorg, LinkedIn (LinkupAPI), webben och playdesc inför en kontakt. */
export function PrecontactBrief({ slug, companyId, companyName }: { slug: string; companyId: string; companyName: string }) {
  const [brief, setBrief] = useState<Brief | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    getLatestBrief(slug, companyId).then((r) => { if (alive) setBrief(r.brief); }).catch(() => null);
    // Ett utkast som körde researchen delar den här, så rutan visar samma resultat.
    const onBrief = (e: Event) => { const d = (e as CustomEvent).detail; if (d?.companyId === companyId && d.brief) setBrief(d.brief); };
    window.addEventListener('playdesc:brief', onBrief);
    return () => { alive = false; window.removeEventListener('playdesc:brief', onBrief); };
  }, [slug, companyId]);

  async function run() {
    setBusy(true); setError(null);
    const r = await runBrief(slug, companyId).catch((e) => ({ error: String(e?.message ?? e) } as { error: string }));
    setBusy(false);
    if ('brief' in r && r.brief) { setBrief(r.brief); } else setError(r.error ?? 'Something went wrong.');
  }

  const v = brief ? VERDICT[brief.verdict] ?? VERDICT.caution : null;
  const age = brief ? Math.round((Date.now() - new Date(brief.created_at).getTime()) / 36e5) : 0;
  const ageText = age < 1 ? 'just now' : age < 48 ? `${age} h ago` : `${Math.round(age / 24)} days ago`;
  const count = brief ? brief.content.must_know.length + brief.content.relationship.length + brief.content.watch_out.length + brief.content.openers.length + brief.content.people.reduce((n, p) => n + p.notes.length, 0) : 0;
  const okSources = brief ? brief.sources.filter((x) => x.status === 'ok').length : 0;

  return (
    <section className="pcb">
      <div className="pcb-head">
        <div>
          <span className="dz-kicker">Before you reach out</span>
          <p className="muted">Checks your CRM, your mailbox, LinkedIn (via LinkupAPI), the web and playdesc for anything you need to know about {companyName} and its people.</p>
        </div>
        <button className="btn primary" onClick={run} disabled={busy}>
          {busy ? 'Checking all sources…' : brief ? 'Check again' : 'Check everything before contact'}
        </button>
      </div>
      {busy && <div className="pcb-busy">Reading CRM, emails, LinkedIn profiles and news – this takes up to a minute.</div>}
      {error && <div className="dz-warn">{error}</div>}
      {brief && v && (
        <div className="pcb-body">
          <div className="pcb-verdict-row">
            <span className={`pcb-verdict ${v.cls}`}>{v.label}</span>
            <b>{brief.content.headline}</b>
          </div>
          {brief.content.must_know.length > 0 && (
            <ul className="pcb-summary">{brief.content.must_know.slice(0, 3).map((s, i) => <li key={i}>{s}</li>)}</ul>
          )}
          <div className="pcb-foot">
            <button className="btn" onClick={() => setOpen(true)}>Show full research →</button>
            <span className="muted pcb-meta">{count} points from {okSources} source{okSources === 1 ? '' : 's'} · checked {ageText} · used in full when drafting messages</span>
          </div>
          {open && (
            <Layer title={<>Before you reach out · {companyName}</>} subtitle={<>Checked {ageText} by {brief.created_by}</>} onClose={() => setOpen(false)}>
              <div className="pcb-verdict-row" style={{ marginBottom: 8 }}>
                <span className={`pcb-verdict ${v.cls}`}>{v.label}</span>
                <b>{brief.content.headline}</b>
              </div>
          <List title="Must know" items={brief.content.must_know} />
          <List title="Relationship so far" items={brief.content.relationship} />
          {brief.content.people.length > 0 && (
            <div className="pcb-sec">
              <h4>People</h4>
              {brief.content.people.map((p, i) => (
                <div key={i} className="pcb-person"><b>{p.name}</b><ul>{p.notes.map((n, j) => <li key={j}>{n}</li>)}</ul></div>
              ))}
            </div>
          )}
          <List title="Watch out" items={brief.content.watch_out} />
          <List title="Good openers" items={brief.content.openers} />
          {!!brief.content.web_sources?.length && (
            <div className="pcb-links">
              {brief.content.web_sources.map((s) => <a key={s.url} href={s.url} target="_blank" rel="noreferrer">{s.title || new URL(s.url).hostname}</a>)}
            </div>
          )}
          <div className="pcb-sources">
            {brief.sources.map((s) => (
              <span key={s.key} className={`pcb-src ${s.status}`} title={s.detail}>
                <i>{STATUS[s.status]}</i>{s.label}: {s.detail}
                {s.key === 'mail' && (s.status === 'not_connected' || /read access|reconnect/i.test(s.detail)) && <> – <a href={`/t/${slug}/mailbox`}>connect</a></>}
                {(s.key === 'crm' || s.key === 'linkedin') && s.status === 'not_connected' && <> – <a href={`/t/${slug}/settings`}>connect</a></>}
              </span>
            ))}
          </div>
          <div className="muted pcb-meta">Checked {age < 1 ? 'just now' : age < 48 ? `${age} h ago` : `${Math.round(age / 24)} days ago`} by {brief.created_by}</div>
            </Layer>
          )}
        </div>
      )}
    </section>
  );
}
