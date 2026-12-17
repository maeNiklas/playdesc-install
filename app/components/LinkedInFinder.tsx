'use client';

import { BlockedIcon } from './BlockedIcon';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { addLinkedInContact, enrichCompanyFromLinkedIn, searchLinkedInPeople } from '../t/[slug]/linkedin-actions';

type Hit = { name: string; title: string | null; location: string | null; linkedin_url: string | null; saved?: boolean; blocked_reason?: string | null };

/** Hitta personer på bolaget via LinkedIn (LinkupAPI) och lägg till dem som kontakter. */
export function LinkedInFinder({ slug, companyId, suggestion = '' }: { slug: string; companyId: string; suggestion?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState(suggestion);
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [added, setAdded] = useState<Record<number, boolean>>({});

  async function search() {
    setBusy(true); setErr(''); setAdded({});
    const r = await searchLinkedInPeople(slug, companyId, title);
    setBusy(false);
    if ('error' in r && r.error) return setErr(r.error);
    setHits((r as any).people ?? []);
  }
  async function add(h: Hit, i: number) {
    const r = await addLinkedInContact(slug, companyId, { name: h.name, title: h.title, location: h.location, linkedin_url: h.linkedin_url });
    if ('error' in r && r.error) return setErr(r.error);
    setAdded({ ...added, [i]: true });
    router.refresh();
  }

  if (!open) return <button type="button" className="btn li-btn" onClick={() => setOpen(true)}>in Find people on LinkedIn</button>;
  return (
    <div className="li-finder" onClick={(e) => e.stopPropagation()}>
      <form className="li-search" onSubmit={(e) => { e.preventDefault(); search(); }}>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Role, e.g. CFO, Head of Sales, CTO (empty = everyone)" aria-label="Role to search for" />
        <button className="btn-primary" disabled={busy}>{busy ? 'Searching…' : 'Search'}</button>
        <button type="button" className="btn" onClick={() => { setOpen(false); setHits(null); setErr(''); }}>Close</button>
      </form>
      {err && <div className="email-err">{err}</div>}
      {hits && hits.length === 0 && <div className="muted" style={{ fontSize: 12 }}>No people found. Try another role or leave it empty.</div>}
      {hits && hits.length > 0 && (
        <ul className="li-hits">
          {hits.map((h, i) => (
            <li key={i}>
              <div style={{ minWidth: 0 }}>
                <b>{h.linkedin_url ? <a href={h.linkedin_url} target="_blank" rel="noreferrer">{h.name}</a> : h.name}</b><BlockedIcon reason={h.blocked_reason} />
                <div className="muted" style={{ fontSize: 12 }}>{[h.title, h.location].filter(Boolean).join(' · ')}</div>
              </div>
              {h.saved || added[i] ? <span className="muted" style={{ fontSize: 12 }}>✓ Saved</span>
                : <button type="button" className="btn" onClick={() => add(h, i)}>+ Add</button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function EnrichFromLinkedIn({ slug, companyId }: { slug: string; companyId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok?: string; error?: string } | null>(null);
  return (
    <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
      <button type="button" className="btn li-btn" disabled={busy} onClick={async () => {
        setBusy(true); setMsg(null);
        const r = await enrichCompanyFromLinkedIn(slug, companyId);
        setBusy(false); setMsg(r as any);
        if ('ok' in r) router.refresh();
      }}>{busy ? 'Fetching…' : 'in Fill in from LinkedIn'}</button>
      {msg?.ok && <span className="muted" style={{ fontSize: 12 }}>✓ {msg.ok}</span>}
      {msg?.error && <span className="email-err" style={{ width: 'auto' }}>{msg.error}</span>}
    </span>
  );
}
