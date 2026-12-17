'use client';

import { useRouter } from 'next/navigation';
import { useActionState, useState } from 'react';
import { FitRing } from '../../../components/FitRing';
import { SENSITIVITY, type SensitivityLevel } from '@/lib/sensitivity';
import { findCompaniesForReference, saveDisqualifiers, saveQualifiers, saveSignalSensitivity, setReferenceCompany } from './actions';

type Ref = { id: string; name: string; domain: string | null; reference_note: string | null; fit_score: number | null; fit_grade?: string | null };
type Candidate = { id: string; name: string; domain: string | null; fit_score: number | null; fit_grade: string | null; fit_summary?: string | null };

const DQ_PLACEHOLDER = `One criterion per line, e.g.
- Fewer than 20 employees
- Public sector, municipalities and government agencies
- Companies headquartered outside the Nordics
- Already a customer of a direct competitor (e.g. Acme Planning)
- Consulting firms and agencies`;

const Q_PLACEHOLDER = `One criterion per line, e.g.
- 200–2,000 employees
- Has a dedicated FP&A or controlling team
- Raised funding in the last 12 months
- Uses Excel-based budgeting today
- New CFO or Head of Finance in the last 6 months
- Headquartered in Sweden, Norway, Denmark or Finland`;

export function QualifiersForm({ slug, value }: { slug: string; value: string }) {
  const [state, action, pending] = useActionState(saveQualifiers.bind(null, slug), null as null | { error?: string; ok?: string });
  return (
    <form action={action} className="form">
      <label htmlFor="q">Qualification criteria
        <textarea id="q" name="qualifiers" defaultValue={value} placeholder={Q_PLACEHOLDER} style={{ minHeight: 150 }} maxLength={5000} />
      </label>
      <div><button className="btn-primary" disabled={pending}>{pending ? 'Saving…' : 'Save criteria'}</button></div>
      {state?.ok && <div className="notice">{state.ok}</div>}
      {state?.error && <div className="notice err">{state.error}</div>}
    </form>
  );
}

export function DisqualifiersForm({ slug, value }: { slug: string; value: string }) {
  const [state, action, pending] = useActionState(saveDisqualifiers.bind(null, slug), null as null | { error?: string; ok?: string });
  return (
    <form action={action} className="form">
      <label htmlFor="dq">Disqualification criteria
        <textarea id="dq" name="disqualifiers" defaultValue={value} placeholder={DQ_PLACEHOLDER} style={{ minHeight: 150 }} maxLength={5000} />
      </label>
      <div><button className="btn-primary" disabled={pending}>{pending ? 'Saving…' : 'Save criteria'}</button></div>
      {state?.ok && <div className="notice">{state.ok}</div>}
      {state?.error && <div className="notice err">{state.error}</div>}
    </form>
  );
}

function AddRef({ slug, c, onDone }: { slug: string; c: Candidate; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <li className="ref-row">
      <div className="inline" style={{ gap: 10 }}>
        <FitRing score={c.fit_score} grade={c.fit_grade} size={40} />
        <div><b>{c.name}</b>{c.domain && <span className="muted"> · {c.domain}</span>}{c.fit_summary && <div className="muted" style={{ fontSize: 12 }}>{c.fit_summary}</div>}</div>
      </div>
      {open ? (
        <div className="inline" style={{ flexWrap: 'wrap' }}>
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why is this a great customer? (optional)" style={{ minWidth: 240 }} className="ref-note" />
          <button className="btn-primary" disabled={busy} onClick={async () => { setBusy(true); await setReferenceCompany(slug, c.id, true, note); setBusy(false); onDone(); }}>Add</button>
          <button className="btn" onClick={() => setOpen(false)}>Cancel</button>
        </div>
      ) : <button className="btn" onClick={() => setOpen(true)}>★ Add as reference</button>}
    </li>
  );
}

export function ReferenceCompanies({ slug, refs, candidates }: { slug: string; refs: Ref[]; candidates: Candidate[] }) {
  const router = useRouter();
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Candidate[] | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const done = () => { setHits(null); setQ(''); router.refresh(); };
  return (
    <>
      {refs.length > 0 ? (
        <ul className="ref-list">
          {refs.map((r) => (
            <li key={r.id} className="ref-row">
              <div className="inline" style={{ gap: 10 }}>
                <FitRing score={r.fit_score} grade={r.fit_grade} size={40} />
                <div>
                  <a href={`/t/${slug}/companies/${r.id}`}><b>★ {r.name}</b></a>{r.domain && <span className="muted"> · {r.domain}</span>}
                  {editing === r.id ? (
                    <div className="inline" style={{ marginTop: 4, flexWrap: 'wrap' }}>
                      <input value={note} onChange={(e) => setNote(e.target.value)} className="ref-note" style={{ minWidth: 260 }} placeholder="Why is this a great customer?" />
                      <button className="btn" onClick={async () => { await setReferenceCompany(slug, r.id, true, note); setEditing(null); router.refresh(); }}>Save</button>
                    </div>
                  ) : <div className="muted" style={{ fontSize: 12 }}>{r.reference_note || 'No note'} · <button className="linkbtn" onClick={() => { setEditing(r.id); setNote(r.reference_note ?? ''); }}>edit</button></div>}
                </div>
              </div>
              <button className="btn" onClick={async () => { await setReferenceCompany(slug, r.id, false); router.refresh(); }}>Remove</button>
            </li>
          ))}
        </ul>
      ) : <p className="muted" style={{ margin: 0 }}>No reference companies yet.</p>}

      <h3 style={{ margin: '10px 0 0', fontSize: 14 }}>Add reference companies</h3>
      <form className="inline" onSubmit={async (e) => { e.preventDefault(); setHits(await findCompaniesForReference(slug, q)); }}>
        <span className="pill"><span className="faint">Find</span><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Company name or domain" /></span>
        <button className="btn">Search</button>
        {hits && <button type="button" className="btn" onClick={() => setHits(null)}>Show highest fit</button>}
      </form>
      {(hits ?? candidates).length > 0 ? (
        <>
          {!hits && <div className="muted" style={{ fontSize: 12 }}>Companies with the highest fit grade:</div>}
          <ul className="ref-list">{(hits ?? candidates).map((c) => <AddRef key={c.id} slug={slug} c={c} onDone={done} />)}</ul>
        </>
      ) : <p className="muted" style={{ margin: 0, fontSize: 13 }}>{hits ? 'No matching companies.' : 'Evaluate fit on some companies first, or search for a company above.'}</p>}
    </>
  );
}

const SENS_HELP: Record<number, string> = {
  1: 'Only strong signals: high-value signal types that clearly match "What to listen for", at companies with a good ICP fit.',
  2: 'Clear, relevant signals. Weaker ones only show up at companies with a strong ICP fit.',
  3: 'Relevant signals; weak or generic signals need a good ICP fit to count. Disqualified companies are hidden.',
  4: 'Most signals, including weaker and indirect ones. Disqualified companies are shown too.',
  5: 'Every signal counts – nothing is hidden.',
};

export function SensitivitySlider({ slug, value }: { slug: string; value: SensitivityLevel }) {
  const router = useRouter();
  const [level, setLevel] = useState<number>(value);
  const [state, setState] = useState<'' | 'saving' | 'saved' | 'error'>('');
  async function save(v: number) {
    setState('saving');
    const r = await saveSignalSensitivity(slug, v);
    setState('error' in r && r.error ? 'error' : 'saved');
    router.refresh();
    setTimeout(() => setState(''), 1500);
  }
  return (
    <div className="sens">
      <div className="sens-ends"><span>Only strong signals</span><span>All signals</span></div>
      <input type="range" min={1} max={5} step={1} value={level} aria-label="Signal sensitivity"
        onChange={(e) => setLevel(Number(e.target.value))} onMouseUp={() => save(level)} onTouchEnd={() => save(level)} onKeyUp={() => save(level)} />
      <div className="sens-ticks">{[1, 2, 3, 4, 5].map((n) => <span key={n} className={n === level ? 'on' : ''}>{SENSITIVITY[n as SensitivityLevel].label}</span>)}</div>
      <p style={{ margin: 0 }}><b>{SENSITIVITY[level as SensitivityLevel].label}:</b> {SENS_HELP[level]}
        {state === 'saving' && <span className="muted"> · Saving…</span>}{state === 'saved' && <span className="muted"> · ✓ Saved</span>}{state === 'error' && <span className="err-text"> · Could not save</span>}</p>
    </div>
  );
}
