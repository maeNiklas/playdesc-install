'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { deleteUnfollowed, followCompany } from './sourcing-actions';

export type UnfollowedRow = { id: string; name: string; domain: string | null; country: string | null; unfollowed_at: string; unfollowed_by: string | null; signals: number; contacts: number };

/** Listan "Not followed": bolag man slutat följa – följ igen eller radera. */
export function UnfollowedList({ slug, rows, canDelete, crm }: { slug: string; rows: UnfollowedRow[]; canDelete: boolean; crm?: { label: string; on: boolean } | null }) {
  const router = useRouter();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, start] = useTransition();
  const [msg, setMsg] = useState<{ text: string; err?: boolean } | null>(null);
  const all = rows.length > 0 && rows.every((r) => picked.has(r.id));
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  function remove(ids: string[]) {
    if (!ids.length) return;
    const names = rows.filter((r) => ids.includes(r.id)).map((r) => r.name);
    if (!confirm(`Delete ${ids.length === 1 ? names[0] : `${ids.length} companies`} permanently?\n\nTheir people, signals and activities are deleted too${crm?.on ? `, and the companies are deleted in ${crm.label}` : ''}. This cannot be undone.`)) return;
    start(async () => {
      const r = await deleteUnfollowed(slug, ids);
      setMsg(r.error ? { text: 'Could not delete: ' + r.error, err: true } : { text: `Deleted ${r.deleted} ${r.deleted === 1 ? 'company' : 'companies'}.${r.crm ?? ''}` });
      setPicked(new Set());
      router.refresh();
    });
  }
  function follow(id: string) {
    start(async () => { await followCompany(slug, id); setMsg({ text: 'The company is followed again and back in Signal Sourcing.' }); router.refresh(); });
  }

  if (!rows.length) return <div className="dir-empty">No companies here. Use “✕ Stop following” on a company in Opportunity Desk to move it here.</div>;
  return (
    <>
      {msg && <div className={`notice${msg.err ? ' err' : ''}`} style={{ margin: '0 0 12px' }}>{msg.text}</div>}
      {canDelete && (
        <div className="acts" style={{ alignItems: 'center', margin: '0 0 12px', gap: 8 }}>
          <button className="btn" disabled={busy || !picked.size} onClick={() => remove([...picked])}>{busy ? 'Working…' : `Delete selected${picked.size ? ` (${picked.size})` : ''}`}</button>
          <span className="muted" style={{ fontSize: 12 }}>Deleting removes the company with its people, signals and activities.</span>
        </div>
      )}
      <div className="dir-scroll">
        <table className="dir-table">
          <thead><tr>
            {canDelete && <th style={{ width: 32 }}><input type="checkbox" aria-label="Select all" checked={all} onChange={() => setPicked(all ? new Set() : new Set(rows.map((r) => r.id)))} /></th>}
            <th>Company</th><th>Country</th><th>Not followed since</th><th className="num">Signals</th><th className="num">Contacts</th><th></th>
          </tr></thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id}>
                {canDelete && <td><input type="checkbox" aria-label={`Select ${c.name}`} checked={picked.has(c.id)} onChange={() => toggle(c.id)} /></td>}
                <td>
                  <Link className="dir-name" href={`/t/${slug}/companies/${c.id}`}>{c.name}</Link>
                  {c.domain ? <a className="dir-sub" href={`https://${c.domain}`} target="_blank" rel="noreferrer">{c.domain} ↗</a> : <span className="dir-sub">No domain</span>}
                </td>
                <td>{c.country ?? <span className="muted">–</span>}</td>
                <td><span title={c.unfollowed_by ?? undefined}>{new Date(c.unfollowed_at).toLocaleDateString('en-GB', { timeZone: 'Europe/Stockholm', day: 'numeric', month: 'short', year: 'numeric' })}</span>{c.unfollowed_by && <span className="dir-sub">by {c.unfollowed_by.split('@')[0]}</span>}</td>
                <td className="num">{c.signals}</td>
                <td className="num">{c.contacts}</td>
                <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                  <button className="btn" disabled={busy} onClick={() => follow(c.id)}>Follow again</button>
                  {canDelete && <button className="btn" disabled={busy} onClick={() => remove([c.id])} style={{ marginLeft: 6 }}>Delete</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
