'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { enrichAllabolag, evaluateFit, syncCompanyCrm } from './actions';

/** Hämta org.nr, omsättning och resultat från allabolag.se (bolagssidan). */
export function AllabolagButton({ slug, companyId, done, enabled }: { slug: string; companyId: string; done: boolean; enabled: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok?: string; error?: string } | null>(null);
  return (
    <div className="acts" style={{ alignItems: 'center' }}>
      <button className="btn" disabled={busy || !enabled} title={enabled ? undefined : 'Connect an AI account under Settings first'} onClick={async () => {
        setBusy(true); setMsg(null);
        const r = await enrichAllabolag(slug, companyId);
        setBusy(false); setMsg(r);
        if (r.ok) router.refresh();
      }}>{busy ? 'Searching allabolag.se… (up to a minute)' : done ? '↻ Update from allabolag.se' : '＋ Enrich from allabolag.se'}</button>
      {msg?.ok && <span className="muted" style={{ fontSize: 12 }}>{msg.ok}</span>}
      {msg?.error && <span className="err-text" style={{ fontSize: 12 }}>{msg.error}</span>}
    </div>
  );
}

/** Bedöm ett enskilt bolag (bolagssidan). */
export function EvaluateFitButton({ slug, companyId, done }: { slug: string; companyId: string; done: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <div className="acts">
      <button className={done ? 'btn' : 'btn-primary'} disabled={busy} onClick={async () => {
        setBusy(true); setError('');
        const r = await evaluateFit(slug, companyId);
        setBusy(false);
        if ('error' in r && r.error) setError(r.error); else router.refresh();
      }}>{busy ? 'Researching the company… (up to a minute)' : done ? 'Re-evaluate fit' : '✦ Evaluate fit'}</button>
      {error && <span className="err-text" style={{ fontSize: 13 }}>{error}</span>}
    </div>
  );
}

/** Bedöm flera bolag i följd (Companies-listan), ett i taget så att det går att avbryta. */
export function BulkFit({ slug, ids, enabled }: { slug: string; ids: string[]; enabled: boolean }) {
  const router = useRouter();
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState(0);
  const [failed, setFailed] = useState(0);
  const [msg, setMsg] = useState('');
  const stop = useRef(false);
  const [batch, setBatch] = useState(10);
  if (!ids.length) return null;
  async function run() {
    stop.current = false; setRunning(true); setDone(0); setFailed(0); setMsg('');
    const todo = ids.slice(0, batch);
    let ok = 0, bad = 0;
    for (const id of todo) {
      if (stop.current) break;
      const r = await evaluateFit(slug, id);
      if ('error' in r && r.error) {
        bad++; setFailed(bad); setMsg(r.error);
        if (/Context first|No AI account/.test(r.error)) break;
      } else { ok++; setDone(ok); }
      if (ok % 3 === 0) router.refresh();
    }
    setRunning(false); router.refresh();
  }
  const total = Math.min(batch, ids.length);
  return (
    <div className="fit-banner">
      <div className="fit-banner-top">
        <h3><span aria-hidden="true">✦</span><span><b>{ids.length}</b> {ids.length === 1 ? 'company has' : 'companies have'} no fit grade yet</span></h3>
        <div className="inline" style={{ gap: 8 }}>
          {!running && (
            <select value={batch} onChange={(e) => setBatch(Number(e.target.value))} aria-label="How many to evaluate">
              {[5, 10, 25, 50, 100].filter((n) => n <= Math.max(5, ids.length)).map((n) => <option key={n} value={n}>Next {n}</option>)}
            </select>
          )}
          {running
            ? <button className="stop" onClick={() => { stop.current = true; }}>Stop after current</button>
            : <button className="go" onClick={run} disabled={!enabled} title={enabled ? undefined : 'Connect an AI account under Settings first'}>✦ Evaluate fit</button>}
        </div>
      </div>
      {running && (
        <>
          <div className="fit-progress"><span style={{ width: `${((done + failed) / total) * 100}%` }} /></div>
          <p>Researching on the web… {done + failed} of {total} done{failed ? ` (${failed} failed)` : ''}. Keep this page open while it runs.</p>
        </>
      )}
      {!running && (done > 0 || failed > 0) && <p>Done: {done} graded{failed ? `, ${failed} failed` : ''}.</p>}
      {msg && <div className="err">{msg}</div>}
      <p>Each company is researched on the web with your connected AI account (about 20–60 seconds and one paid web search per company) and graded against your Context.</p>
    </div>
  );
}

/** Synka bolaget (och dess personer) från CRM:et – bolagskortet. */
export function CrmSyncButton({ slug, companyId, label }: { slug: string; companyId: string; label: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; err?: boolean } | null>(null);
  return (
    <div className="acts" style={{ alignItems: 'center' }}>
      <button className="btn" disabled={busy} onClick={async () => {
        setBusy(true); setMsg(null);
        const r = await syncCompanyCrm(slug, companyId);
        setBusy(false);
        setMsg(r.error ? { text: r.error, err: true } : { text: r.ok ?? 'Synced.' });
        if (!r.error) router.refresh();
      }}>{busy ? `Syncing from ${label}…` : `↻ Sync from ${label}`}</button>
      {msg && <span className={msg.err ? 'err-text' : 'muted'} style={{ fontSize: 12 }}>{msg.text}</span>}
    </div>
  );
}
