'use client';

import { useRouter } from 'next/navigation';
import { createContext, useContext, useRef, useState, type ReactNode } from 'react';
import { evaluateFit } from '../t/[slug]/companies/actions';
import { setHyperfocus } from '../t/[slug]/companies/focus-actions';
import { bulkDeleteCompanies, bulkDeleteContacts, bulkSetSourcing, bulkUnfollow, companiesOfContacts } from '../t/[slug]/bulk-actions';

type Sel = { ids: string[]; picked: Set<string>; toggle: (id: string) => void; setAll: (on: boolean) => void; clear: () => void };
const Ctx = createContext<Sel | null>(null);
const useSel = () => useContext(Ctx)!;

/** Håller reda på vilka rader i en lista som är markerade. */
export function SelectionProvider({ ids, children }: { ids: string[]; children: ReactNode }) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const value: Sel = {
    ids,
    picked,
    toggle: (id) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; }),
    setAll: (on) => setPicked(on ? new Set(ids) : new Set()),
    clear: () => setPicked(new Set()),
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function SelectAll() {
  const s = useSel();
  const all = s.ids.length > 0 && s.ids.every((id) => s.picked.has(id));
  const some = !all && s.picked.size > 0;
  return <input type="checkbox" className="bulk-check" aria-label="Select all on this page" checked={all}
    ref={(el) => { if (el) el.indeterminate = some; }} onChange={() => s.setAll(!all)} />;
}

export function RowCheck({ id, label }: { id: string; label: string }) {
  const s = useSel();
  return <input type="checkbox" className="bulk-check" aria-label={`Select ${label}`} checked={s.picked.has(id)} onChange={() => s.toggle(id)} />;
}

/** Kör fit-bedömning bolag för bolag, med förlopp och möjlighet att avbryta. */
function useFitRunner(slug: string) {
  const router = useRouter();
  const [prog, setProg] = useState<{ done: number; failed: number; total: number } | null>(null);
  const stop = useRef(false);
  async function run(companyIds: string[]): Promise<string> {
    stop.current = false;
    let done = 0, failed = 0, last = '';
    setProg({ done, failed, total: companyIds.length });
    for (const id of companyIds) {
      if (stop.current) break;
      const r = await evaluateFit(slug, id);
      if ('error' in r && r.error) { failed++; last = r.error; if (/Context first|No AI account/.test(r.error)) break; } else done++;
      setProg({ done, failed, total: companyIds.length });
      if (done && done % 3 === 0) router.refresh();
    }
    setProg(null);
    router.refresh();
    return `Fit evaluated for ${done} ${done === 1 ? 'company' : 'companies'}${failed ? `, ${failed} failed${last ? ` (${last})` : ''}` : ''}${stop.current ? ' – stopped' : ''}.`;
  }
  return { prog, run, stop: () => { stop.current = true; } };
}

function Bar({ children, msg, prog, onStop }: { children: ReactNode; msg: { text: string; err?: boolean } | null; prog: { done: number; failed: number; total: number } | null; onStop: () => void }) {
  const s = useSel();
  if (!s.picked.size && !msg && !prog) return null;
  return (
    <div className="bulk-bar" role="toolbar" aria-label="Actions for selected rows">
      {prog ? (
        <>
          <b>Evaluating fit… {prog.done + prog.failed} of {prog.total}</b>
          <div className="bulk-progress"><span style={{ width: `${((prog.done + prog.failed) / Math.max(1, prog.total)) * 100}%` }} /></div>
          <button className="btn" onClick={onStop}>Stop after current</button>
          <span className="bulk-hint">Keep this page open – about 20–60 seconds per company.</span>
        </>
      ) : (
        <>
          {s.picked.size > 0 && <b>{s.picked.size} selected</b>}
          {s.picked.size > 0 && children}
          {s.picked.size > 0 && <button className="btn bulk-clear" onClick={s.clear}>Clear</button>}
          {msg && <span className={msg.err ? 'bulk-msg err-text' : 'bulk-msg'}>{msg.text}</span>}
        </>
      )}
    </div>
  );
}

type CrmDel = { label: string; on: boolean } | null;

export function CompanyBulkBar({ slug, canDelete, ai, crm }: { slug: string; canDelete: boolean; ai: boolean; crm: CrmDel }) {
  const s = useSel();
  const router = useRouter();
  const fit = useFitRunner(slug);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; err?: boolean } | null>(null);
  const ids = () => [...s.picked];
  async function act(fn: () => Promise<{ count?: number; error?: string; crm?: string }>, ok: (n: number) => string) {
    setBusy(true); setMsg(null);
    const r = await fn();
    setBusy(false);
    if (r.error) setMsg({ text: r.error, err: true }); else { setMsg({ text: ok(r.count ?? 0) + (r.crm ?? '') }); s.clear(); }
    router.refresh();
  }
  const n = s.picked.size;
  const plural = (k: number) => `${k} ${k === 1 ? 'company' : 'companies'}`;
  return (
    <Bar msg={msg} prog={fit.prog} onStop={fit.stop}>
      <button className="btn-primary" disabled={busy || !ai} title={ai ? 'Research each company on the web and grade it against your Context' : 'Connect an AI account under Settings first'}
        onClick={async () => { const list = ids(); setMsg(null); s.clear(); setMsg({ text: await fit.run(list) }); }}>✦ Evaluate fit</button>
      <button className="btn" disabled={busy} onClick={() => act(() => setHyperfocus(slug, ids(), true), (k) => `${plural(k)} in hyperfocus.`)}>★ Hyperfocus</button>
      <button className="btn" disabled={busy} onClick={() => act(() => setHyperfocus(slug, ids(), false), (k) => `Hyperfocus removed from ${plural(k)}.`)}>Remove hyperfocus</button>
      <button className="btn" disabled={busy} onClick={() => act(() => bulkSetSourcing(slug, ids(), true), (k) => `${plural(k)} added to Signal Sourcing.`)}>◎ Add to Signal Sourcing</button>
      <button className="btn" disabled={busy} onClick={() => act(() => bulkSetSourcing(slug, ids(), false), (k) => `${plural(k)} removed from Signal Sourcing.`)}>Remove from Signal Sourcing</button>
      <button className="btn" disabled={busy} onClick={() => {
        if (!confirm(`Stop following ${plural(n)}?\n\nThey leave Signal Sourcing, their open signals leave Opportunity Desk, and they move to Companies → Not followed.`)) return;
        act(() => bulkUnfollow(slug, ids()), (k) => `${plural(k)} moved to Not followed.`);
      }}>✕ Stop following</button>
      {canDelete && <button className="btn bulk-danger" disabled={busy} onClick={() => {
        if (!confirm(`Delete ${plural(n)} permanently?\n\nTheir people, signals and activities are deleted too${crm?.on ? `, and the companies are deleted in ${crm.label}` : ''}. This cannot be undone.`)) return;
        act(() => bulkDeleteCompanies(slug, ids()), (k) => `Deleted ${plural(k)}.`);
      }}>Delete</button>}
    </Bar>
  );
}

export function ContactBulkBar({ slug, canDelete, ai, crm }: { slug: string; canDelete: boolean; ai: boolean; crm: CrmDel }) {
  const s = useSel();
  const router = useRouter();
  const fit = useFitRunner(slug);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; err?: boolean } | null>(null);
  const n = s.picked.size;
  const plural = (k: number) => `${k} ${k === 1 ? 'contact' : 'contacts'}`;
  return (
    <Bar msg={msg} prog={fit.prog} onStop={fit.stop}>
      <button className="btn-primary" disabled={busy || !ai} title={ai ? 'Evaluate the ICP fit of the companies these people work at' : 'Connect an AI account under Settings first'}
        onClick={async () => {
          setBusy(true); setMsg(null);
          const companies = await companiesOfContacts(slug, [...s.picked]);
          setBusy(false);
          if (!companies.length) { setMsg({ text: 'None of the selected contacts has a company to evaluate.', err: true }); return; }
          s.clear();
          setMsg({ text: await fit.run(companies) });
        }}>✦ Evaluate company fit</button>
      {canDelete && <button className="btn bulk-danger" disabled={busy} onClick={async () => {
        if (!confirm(`Delete ${plural(n)} permanently?\n\n${crm?.on ? `They are deleted in ${crm.label} too. ` : ''}Their companies and the signals on those companies stay. This cannot be undone.`)) return;
        setBusy(true); setMsg(null);
        const r = await bulkDeleteContacts(slug, [...s.picked]);
        setBusy(false);
        if (r.error) setMsg({ text: r.error, err: true }); else { setMsg({ text: `Deleted ${plural(r.count ?? 0)}.${r.crm ?? ''}` }); s.clear(); }
        router.refresh();
      }}>Delete</button>}
    </Bar>
  );
}
