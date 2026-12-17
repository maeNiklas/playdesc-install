'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { SignalBody } from '../../../components/SignalBody';
import { approveSignals, companyContacts, correctSignal, deleteSignal, dismissRejected, fixRejected, searchCompanies, type Correction } from './actions';

export type Draft = {
  about: 'company' | 'contact';
  company: { id?: string; name: string; domain: string | null };
  person: { id?: string; full_name: string; email: string | null; linkedin_url: string | null; title: string | null } | null;
  title: string; type: string; date: string; summary: string | null;
};
export type IncomingEvent = {
  id: string; received_at: string; occurred_at: string; type: string; title: string; summary: string | null; url: string | null;
  details: Record<string, unknown> | null; subject: 'company' | 'contact'; review_status: string | null; reviewed_by: string | null;
  channel: string; channel_ref: string | null;
  company: { id: string; name: string; domain: string | null } | null;
  contact: { id: string; full_name: string; title: string | null; email: string | null; linkedin_url: string | null } | null;
  match: { company?: string; contact?: string | null; notes?: string[]; corrected_by?: string } | null;
};
export type Rejected = { id: number; received_at: string; channel: string; channel_ref: string | null; status: string; error: string | null; payload: unknown; draft: Draft };

const COMPANY_HOW: Record<string, [string, 'ok' | 'warn' | 'new']> = {
  domain: ['Matched on domain', 'ok'], contact: ['Found via the person', 'ok'], name: ['Matched on exact name', 'warn'], new: ['New company', 'new'], manual: ['Set manually', 'ok'],
};
const CONTACT_HOW: Record<string, [string, 'ok' | 'warn' | 'new']> = {
  email: ['Matched on email', 'ok'], linkedin: ['Matched on LinkedIn', 'ok'], name: ['Matched on name at the company', 'warn'], new: ['New person', 'new'], manual: ['Set manually', 'ok'],
};
const CHANNEL: Record<string, string> = { webhook: 'Webhook', api: 'API', clay: 'Clay', mcp: 'MCP', ai_research: 'MCP', manual: 'Manual' };
const fmt = (iso: string, time = false) => new Date(iso).toLocaleString('sv-SE', { timeZone: 'Europe/Stockholm', ...(time ? {} : { hour: undefined, minute: undefined }) }).slice(0, time ? 16 : 10);

export function ReviewBar({ slug, ids }: { slug: string; ids: string[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  if (!ids.length) return null;
  return (
    <button className="btn" disabled={busy} onClick={async () => {
      if (!confirm(`Mark all ${ids.length} signals on this page as correct?`)) return;
      setBusy(true); await approveSignals(slug, ids); setBusy(false); router.refresh();
    }}>{busy ? 'Saving…' : `Everything on this page looks right (${ids.length})`}</button>
  );
}

export function IncomingSignal({ slug, e, types }: { slug: string; e: IncomingEvent; types: [string, string][] }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ch = COMPANY_HOW[e.match?.company ?? ''] ?? null;
  const pp = e.match?.contact ? CONTACT_HOW[e.match.contact] ?? null : null;
  const pending = e.review_status === 'pending';

  async function run(fn: () => Promise<{ error?: string } | { ok: boolean }>) {
    setBusy(true); setError(null);
    const r = await fn().catch((x) => ({ error: String(x?.message ?? x) }));
    setBusy(false);
    if ('error' in r && r.error) setError(r.error); else { setEditing(false); router.refresh(); }
  }

  return (
    <article className={`inc${pending ? ' pending' : ''}`}>
      <div className="inc-meta">
        <span>{CHANNEL[e.channel] ?? e.channel}{e.channel_ref ? ` · ${e.channel_ref}` : ''}</span>
        <span>Received {fmt(e.received_at, true)}</span>
        <span>Signal date <b>{fmt(e.occurred_at)}</b></span>
        {pending ? <span className="inc-flag">Needs review</span> : e.reviewed_by ? <span className="muted">✓ Reviewed by {e.reviewed_by}</span> : null}
      </div>
      <div className="inc-who">
        <span className={`inc-about ${e.subject}`}>{e.subject === 'contact' ? 'About a person' : 'About the company'}</span>
        <span className="inc-entity">
          {e.company ? <Link href={`/t/${slug}/companies/${e.company.id}`}><b>{e.company.name}</b></Link> : <i>No company</i>}
          {e.company?.domain && <span className="muted"> · {e.company.domain}</span>}
          {ch && <span className={`inc-how ${ch[1]}`}>{ch[0]}</span>}
        </span>
        {e.contact && (
          <span className="inc-entity">
            <b>{e.contact.full_name}</b>{e.contact.title && <span className="muted"> · {e.contact.title}</span>}
            {pp && <span className={`inc-how ${pp[1]}`}>{pp[0]}</span>}
          </span>
        )}
      </div>
      {!!e.match?.notes?.length && <div className="inc-notes">{e.match.notes.map((n, i) => <div key={i}>⚠ {n}</div>)}</div>}
      <h3 className="inc-title"><span className="chip c-src">{types.find(([k]) => k === e.type)?.[1] ?? e.type}</span> {e.url ? <a href={e.url} target="_blank" rel="noreferrer">{e.title}</a> : e.title}</h3>
      <SignalBody summary={e.summary} details={e.details} />
      {error && <div className="notice err">{error}</div>}
      {editing ? (
        <CorrectionForm slug={slug} types={types} busy={busy} oldCompanyIsNew={e.match?.company === 'new'} oldCompanyName={e.company?.name ?? null}
          initial={{
            about: e.subject, company: { id: e.company?.id, name: e.company?.name ?? '', domain: e.company?.domain ?? null },
            person: e.contact ? { id: e.contact.id, full_name: e.contact.full_name, email: e.contact.email, linkedin_url: e.contact.linkedin_url, title: e.contact.title } : null,
            title: e.title, type: e.type, date: e.occurred_at.slice(0, 10), summary: e.summary,
          }}
          onCancel={() => setEditing(false)} onSave={(c) => run(() => correctSignal(slug, e.id, c))} />
      ) : (
        <div className="inc-acts">
          {pending && <button className="btn-primary" disabled={busy} onClick={() => run(() => approveSignals(slug, [e.id]))}>Looks right</button>}
          <button className="btn" disabled={busy} onClick={() => setEditing(true)}>Correct…</button>
          <button className="btn danger-btn" disabled={busy} onClick={() => { if (confirm('Delete this signal?')) run(() => deleteSignal(slug, e.id)); }}>Delete signal</button>
        </div>
      )}
    </article>
  );
}

export function RejectedItem({ slug, r, types }: { slug: string; r: Rejected; types: [string, string][] }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(fn: () => Promise<any>) {
    setBusy(true); setError(null);
    const res = await fn().catch((x) => ({ error: String(x?.message ?? x) }));
    setBusy(false);
    if (res?.error) setError(res.error); else { setEditing(false); router.refresh(); }
  }
  return (
    <article className="inc rejected">
      <div className="inc-meta">
        <span>{CHANNEL[r.channel] ?? r.channel}{r.channel_ref ? ` · ${r.channel_ref}` : ''}</span>
        <span>Received {fmt(r.received_at, true)}</span>
        <span className="inc-flag bad">{r.status === 'error' ? 'Error' : 'Rejected'}</span>
      </div>
      <div className="err-text" style={{ fontSize: 13 }}>{r.error}</div>
      <h3 className="inc-title">{r.draft.title || <span className="muted">(no title)</span>}{r.draft.company.name && <span className="muted"> · {r.draft.company.name}</span>}</h3>
      {r.payload != null && <details className="slog-raw"><summary>Data received</summary><pre>{JSON.stringify(r.payload, null, 2)}</pre></details>}
      {error && <div className="notice err">{error}</div>}
      {editing ? (
        <CorrectionForm slug={slug} types={types} busy={busy} initial={r.draft} saveLabel="Import signal" onCancel={() => setEditing(false)}
          onSave={(c) => run(() => fixRejected(slug, r.id, c))} />
      ) : (
        <div className="inc-acts">
          <button className="btn-primary" disabled={busy} onClick={() => setEditing(true)}>Fix and import…</button>
          <button className="btn" disabled={busy} onClick={() => run(() => dismissRejected(slug, r.id))}>Ignore</button>
        </div>
      )}
    </article>
  );
}

function CorrectionForm({ slug, initial, types, busy, saveLabel = 'Save correction', oldCompanyIsNew, oldCompanyName, onSave, onCancel }: {
  slug: string; initial: Draft; types: [string, string][]; busy: boolean; saveLabel?: string; oldCompanyIsNew?: boolean; oldCompanyName?: string | null;
  onSave: (c: Correction) => void; onCancel: () => void;
}) {
  const [about, setAbout] = useState(initial.about);
  const [companyMode, setCompanyMode] = useState<'existing' | 'new'>(initial.company.id ? 'existing' : 'new');
  const [company, setCompany] = useState<{ id: string; name: string; domain: string | null } | null>(initial.company.id ? { id: initial.company.id, name: initial.company.name, domain: initial.company.domain } : null);
  const [newCo, setNewCo] = useState({ name: initial.company.id ? '' : initial.company.name, domain: initial.company.id ? '' : initial.company.domain ?? '' });
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<{ id: string; name: string; domain: string | null }[]>([]);
  const [people, setPeople] = useState<{ id: string; full_name: string; title: string | null; email: string | null }[]>([]);
  const [personMode, setPersonMode] = useState<string>(initial.person?.id ? initial.person.id : initial.person ? 'new' : 'none');
  const [newP, setNewP] = useState({ full_name: initial.person && !initial.person.id ? initial.person.full_name : '', email: initial.person && !initial.person.id ? initial.person.email ?? '' : '',
    linkedin_url: initial.person && !initial.person.id ? initial.person.linkedin_url ?? '' : '', title: initial.person && !initial.person.id ? initial.person.title ?? '' : '' });
  const [title, setTitle] = useState(initial.title);
  const [type, setType] = useState(initial.type);
  const [date, setDate] = useState(initial.date);
  const [summary, setSummary] = useState(initial.summary ?? '');
  const [delOld, setDelOld] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => { if (q.trim().length >= 2) searchCompanies(slug, q).then(setHits); else setHits([]); }, 250);
    return () => clearTimeout(t);
  }, [q, slug]);
  useEffect(() => {
    if (companyMode === 'existing' && company) companyContacts(slug, company.id).then(setPeople); else setPeople([]);
  }, [company, companyMode, slug]);

  const currentPerson = initial.person?.id && !people.some((p) => p.id === initial.person!.id) ? initial.person : null;
  const companyChanged = companyMode === 'new' || company?.id !== initial.company.id;

  function submit(ev: React.FormEvent) {
    ev.preventDefault();
    const c: Correction = {
      about,
      company: companyMode === 'existing' && company ? { id: company.id } : { name: newCo.name, domain: newCo.domain || null },
      person: personMode === 'none' ? null : personMode === 'new' ? { full_name: newP.full_name, email: newP.email || null, linkedin_url: newP.linkedin_url || null, title: newP.title || null } : { id: personMode },
      title, type, date, summary: summary || null, deleteOldCompany: delOld,
    };
    onSave(c);
  }

  return (
    <form className="inc-form" onSubmit={submit}>
      <div className="inc-row">
        <span className="lbl">The signal is about</span>
        <div className="seg">
          <button type="button" aria-pressed={about === 'company'} onClick={() => setAbout('company')}>The company</button>
          <button type="button" aria-pressed={about === 'contact'} onClick={() => setAbout('contact')}>A person</button>
        </div>
      </div>

      <fieldset>
        <legend>Company</legend>
        <div className="seg small">
          <button type="button" aria-pressed={companyMode === 'existing'} onClick={() => setCompanyMode('existing')}>Existing company</button>
          <button type="button" aria-pressed={companyMode === 'new'} onClick={() => setCompanyMode('new')}>New company</button>
        </div>
        {companyMode === 'existing' ? (
          <>
            {company && <div className="inc-picked">Selected: <b>{company.name}</b>{company.domain && <span className="muted"> · {company.domain}</span>}</div>}
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search company name or domain" aria-label="Search company" />
            {hits.length > 0 && (
              <div className="inc-hits">
                {hits.map((h) => <button type="button" key={h.id} onClick={() => { setCompany(h); setQ(''); setHits([]); if (personMode !== 'none' && personMode !== 'new') setPersonMode(personMode); }}>{h.name}{h.domain && <span className="muted"> · {h.domain}</span>}</button>)}
              </div>
            )}
          </>
        ) : (
          <div className="inc-grid">
            <label>Name<input value={newCo.name} onChange={(e) => setNewCo({ ...newCo, name: e.target.value })} required /></label>
            <label>Domain<input value={newCo.domain} onChange={(e) => setNewCo({ ...newCo, domain: e.target.value })} placeholder="acme.se" /></label>
            <p className="muted hint">If a company with this domain or exact name already exists, the signal is added to it instead.</p>
          </div>
        )}
        {oldCompanyIsNew && companyChanged && oldCompanyName && (
          <label className="inc-check"><input type="checkbox" checked={delOld} onChange={(e) => setDelOld(e.target.checked)} /> Delete “{oldCompanyName}”, which was created by mistake from this signal (only if no other signals remain on it)</label>
        )}
      </fieldset>

      <fieldset>
        <legend>Person</legend>
        <select value={personMode} onChange={(e) => setPersonMode(e.target.value)} aria-label="Person">
          <option value="none">No person</option>
          {currentPerson && <option value={currentPerson.id}>{currentPerson.full_name} (move to this company)</option>}
          {people.map((p) => <option key={p.id} value={p.id}>{p.full_name}{p.title ? ` – ${p.title}` : ''}{p.email ? ` (${p.email})` : ''}</option>)}
          <option value="new">+ New person…</option>
        </select>
        {personMode === 'new' && (
          <div className="inc-grid">
            <label>Name<input value={newP.full_name} onChange={(e) => setNewP({ ...newP, full_name: e.target.value })} required /></label>
            <label>Job title<input value={newP.title} onChange={(e) => setNewP({ ...newP, title: e.target.value })} /></label>
            <label>Email<input type="email" value={newP.email} onChange={(e) => setNewP({ ...newP, email: e.target.value })} /></label>
            <label>LinkedIn URL<input value={newP.linkedin_url} onChange={(e) => setNewP({ ...newP, linkedin_url: e.target.value })} /></label>
            <p className="muted hint">An existing person with the same email or LinkedIn URL – or the same name at this company – is reused.</p>
          </div>
        )}
      </fieldset>

      <fieldset>
        <legend>Signal</legend>
        <div className="inc-grid">
          <label className="wide">Title<input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={500} /></label>
          <label>Type<select value={type} onChange={(e) => setType(e.target.value)}>{types.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label>Signal date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></label>
          <label className="wide">Information<textarea rows={5} value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="Free text. Lines starting with - become bullet points, **text** becomes bold." /></label>
        </div>
      </fieldset>
      <div className="inc-acts">
        <button className="btn-primary" disabled={busy}>{busy ? 'Saving…' : saveLabel}</button>
        <button type="button" className="btn" onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}
