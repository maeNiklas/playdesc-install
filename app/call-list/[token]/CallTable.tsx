'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { CallRow } from '@/lib/call-list';
import { checkPhone, findPhone, removeCompany, removePerson, sendToList } from './actions';

const HEAT_CLS: Record<string, string> = { Hot: 'hot', Warm: 'warm', Cool: 'cool' };
const PENDING_MAX_MS = 30 * 60 * 1000;

export type ListOption = { id: string; name: string; count: number };

export function CallTable({ rows, token, clay, lists = null }: { rows: CallRow[]; token: string; clay: boolean; lists?: ListOption[] | null }) {
  const router = useRouter();
  const [gone, setGone] = useState<Set<string>>(new Set());
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [target, setTarget] = useState(lists?.[0]?.id ?? 'new');
  const [newName, setNewName] = useState('');
  const [sending, setSending] = useState(false);
  const canSend = lists !== null;

  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const selectTop = (n: number) => setSel(new Set(visibleRows().slice(0, n).map((r) => r.company_id)));
  async function send() {
    if (!sel.size) return;
    if (target === 'new' && !newName.trim()) { setErr('Write a name for the new list, e.g. Maja.'); return; }
    setSending(true); setErr(''); setOk('');
    const ids = [...sel];
    const r = await sendToList(token, ids, target === 'new' ? { newName } : { listId: target }).catch((e) => ({ error: String(e?.message ?? e) }));
    setSending(false);
    if ('error' in r && r.error) return setErr(r.error);
    const name = target === 'new' ? newName.trim() : lists?.find((l) => l.id === target)?.name ?? '';
    setGone((g) => new Set([...g, ...ids]));
    setSel(new Set()); setNewName('');
    setOk(`Sent ${ids.length} ${ids.length === 1 ? 'company' : 'companies'} to ${name}. They are no longer on this list.`);
    router.refresh();
  }

  async function dropCompany(r: CallRow) {
    if (!confirm(`Remove ${r.company} from the call list?`)) return;
    setGone((g) => new Set(g).add(r.company_id));
    const res = await removeCompany(token, r.company_id).catch((e) => ({ error: String(e?.message ?? e) }));
    if ('error' in res && res.error) { setErr(res.error); setGone((g) => { const n = new Set(g); n.delete(r.company_id); return n; }); }
    router.refresh();
  }
  async function dropPerson(r: CallRow) {
    if (!r.contact_id || !confirm(`Remove ${r.person} from the call list?${r.other_people ? ' The next person at the company is shown instead.' : ''}`)) return;
    const res = await removePerson(token, r.contact_id).catch((e) => ({ error: String(e?.message ?? e) }));
    if ('error' in res && res.error) setErr(res.error);
    router.refresh();
  }

  function visibleRows() { return rows.filter((r) => !gone.has(r.company_id)); }
  const visible = visibleRows();
  return (
    <>
      {canSend && (
        <div className="cl-send">
          <span className="cl-muted">Select</span>
          <button type="button" className="cl-chip" onClick={() => selectTop(10)}>Top 10</button>
          <button type="button" className="cl-chip" onClick={() => selectTop(25)}>Top 25</button>
          <button type="button" className="cl-chip" onClick={() => selectTop(50)}>Top 50</button>
          {sel.size > 0 && <button type="button" className="cl-chip" onClick={() => setSel(new Set())}>Clear</button>}
          <span className="cl-sep" />
          <b>{sel.size}</b><span className="cl-muted">selected → send to</span>
          <select value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Send to list">
            {lists!.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.count})</option>)}
            <option value="new">+ New list…</option>
          </select>
          {target === 'new' && <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Name, e.g. Maja" aria-label="New list name" />}
          <button type="button" className="cl-btn primary sm" disabled={!sel.size || sending} onClick={send}>{sending ? 'Sending…' : 'Send'}</button>
        </div>
      )}
      {ok && <div className="cl-ok">{ok}</div>}
      {err && <div className="cl-err">{err}</div>}
      <div className="cl-wrap">
        <table className="cl-table">
          <thead><tr>{canSend && <th aria-label="Select" />}<th>#</th><th>Company</th><th>Person</th><th>Observation</th><th>Contact</th><th>ICP · Heat</th><th aria-label="Actions" /></tr></thead>
          <tbody>
            {visible.map((r, i) => (
              <tr key={r.company_id} className={sel.has(r.company_id) ? 'sel' : undefined}>
                {canSend && <td className="cl-check"><input type="checkbox" checked={sel.has(r.company_id)} onChange={() => toggle(r.company_id)} aria-label={`Select ${r.company}`} /></td>}
                <td className="cl-rank">{i + 1}</td>
                <td>
                  <div className="cl-co">{r.company}</div>
                  {r.domain && <a className="cl-dom" href={`https://${r.domain}`} target="_blank" rel="noopener noreferrer">{r.domain}</a>}
                </td>
                <td>
                  {r.person ? (
                    <div className="cl-person">
                      <div>
                        <div className="cl-name">{r.person}</div>
                        {r.title && <div className="cl-muted">{r.title}</div>}
                      </div>
                      <button type="button" className="cl-x" title={`Remove ${r.person} from the list`} aria-label={`Remove ${r.person}`} onClick={() => dropPerson(r)}>×</button>
                    </div>
                  ) : <span className="cl-muted">No person yet</span>}
                </td>
                <td className="cl-obs">{r.observation ? r.observation.split('\n').map((l, k) => <p key={k}>{l}</p>) : <span className="cl-muted">–</span>}</td>
                <td className="cl-contact">
                  {r.phone
                    ? <a href={`tel:${r.phone.replace(/\s/g, '')}`}>☎ {r.phone}</a>
                    : r.contact_id && <PhoneButton token={token} row={r} clay={clay} />}
                  {r.email && <a href={`mailto:${r.email}`}>✉ {r.email}</a>}
                  {r.linkedin && <a href={r.linkedin} target="_blank" rel="noopener noreferrer">in LinkedIn</a>}
                  {!r.phone && !r.email && !r.linkedin && !r.contact_id && <span className="cl-muted">–</span>}
                </td>
                <td>
                  {r.fit && <span className="cl-pill fit">ICP {r.fit}</span>}
                  <span className={`cl-pill ${HEAT_CLS[r.heat] ?? 'none'}`}>{r.heat}</span>
                </td>
                <td className="cl-act">
                  <button type="button" className="cl-del" title="Remove the company from the call list" onClick={() => dropCompany(r)}>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2m-9 0 1 14h8l1-14" /></svg>
                    <span>Remove</span>
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function PhoneButton({ token, row, clay }: { token: string; row: CallRow; clay: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [requestedAt, setRequestedAt] = useState<number | null>(null);
  const [found, setFound] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const serverPending = row.phone_status === 'pending' && row.phone_at && Date.now() - new Date(row.phone_at).getTime() < PENDING_MAX_MS;
  const waiting = !found && (Boolean(serverPending) || (requestedAt !== null && Date.now() - requestedAt < PENDING_MAX_MS));

  useEffect(() => {
    if (!waiting || !row.contact_id) return;
    let n = 0;
    const t = setInterval(async () => {
      n += 1;
      const r = await checkPhone(token, row.contact_id!).catch(() => null);
      if (r && r.status !== 'pending') {
        clearInterval(t); setRequestedAt(null);
        if (r.value) setFound(r.value); else setMsg('Clay found no number');
        router.refresh();
      }
      if (n >= 60) clearInterval(t);
    }, 6000);
    return () => clearInterval(t);
  }, [waiting, token, row.contact_id, router]);

  if (found) return <a href={`tel:${found.replace(/\s/g, '')}`}>☎ {found}</a>;
  if (!clay) return null;
  if (waiting) return <span className="cl-wait"><img src="/brand/clay.jpg" alt="" width={16} height={16} className="cl-clay pulse" /> Finding number…</span>;
  async function ask() {
    setBusy(true); setMsg('');
    const r = await findPhone(token, row.contact_id!).catch((e) => ({ error: String(e?.message ?? e) }));
    setBusy(false);
    if ('error' in r && r.error) return setMsg(r.error);
    const res = r as { status: string; value: string | null };
    if (res.value) { setFound(res.value); router.refresh(); }
    else if (res.status === 'pending') setRequestedAt(Date.now());
    else setMsg('Clay found no number');
  }
  const missed = !msg && row.phone_status === 'not_found';
  return (
    <span className="cl-phone">
      <button type="button" className="cl-enrich" disabled={busy} onClick={ask} title="Find the mobile number with Clay">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/clay.jpg" alt="" width={16} height={16} className="cl-clay" />
        {busy ? 'Searching…' : missed ? 'Phone: not found – retry' : 'Enrich phone number'}
      </button>
      {msg && <span className="cl-muted">{msg}</span>}
    </span>
  );
}
