'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { checkPeopleWithClay, findPeopleWithClay } from '../t/[slug]/contact-actions';
import { ClayMark } from './ClayFind';

const PENDING_MAX_MS = 30 * 60 * 1000;

/** Clay-knapp som hämtar personer på ett företag och lägger in dem som kontakter. */
export function ClayPeople({ slug, companyId, clay, status = null, at = null, hasPeople = false }: {
  slug: string; companyId: string; clay: boolean; status?: string | null; at?: string | null; hasPeople?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [requestedAt, setRequestedAt] = useState<number | null>(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [needsSetup, setNeedsSetup] = useState(false);

  const serverPending = status === 'pending' && at && Date.now() - new Date(at).getTime() < PENDING_MAX_MS;
  const waiting = Boolean(serverPending) || (requestedAt !== null && Date.now() - requestedAt < PENDING_MAX_MS);

  const report = (r: { status?: string; found?: number; added?: number; error?: string }) => {
    if (r.status === 'found') setMsg(r.added ? `Clay found ${r.found} – added ${r.added} new ${r.added === 1 ? 'person' : 'people'}.` : `Clay found ${r.found}, but they are already here.`);
    else if (r.status === 'not_found') setMsg('Clay did not find any people at this company.');
    if (r.error) setErr(r.error);
  };

  useEffect(() => {
    if (!waiting) return;
    let n = 0;
    const t = setInterval(async () => {
      n += 1;
      const r = await checkPeopleWithClay(slug, companyId).catch(() => null);
      if (r && r.status !== 'pending') { clearInterval(t); setRequestedAt(null); report(r); }
      router.refresh();
      if (n >= 60) clearInterval(t);
    }, 6000);
    return () => clearInterval(t);
  }, [waiting, router, slug, companyId]);

  async function ask() {
    if (!clay) return setNeedsSetup(true);
    setBusy(true); setErr(''); setMsg('');
    const r = await findPeopleWithClay(slug, companyId);
    setBusy(false);
    if ('error' in r && r.error && !('status' in r)) return setErr(r.error);
    const res = r as { status: string; found: number; added: number; error?: string };
    if (res.status === 'pending') setRequestedAt(Date.now()); else report(res);
    router.refresh();
  }

  return (
    <div className="clay-people" onClick={(e) => e.stopPropagation()}>
      {waiting
        ? <span className="clay-wait" title="Clay is looking for people at this company. They appear here automatically."><ClayMark spin /> Finding people…</span>
        : <button type="button" className="clay-btn" disabled={busy} onClick={ask}
            title={clay ? 'Find people at this company with Clay' : 'Find people with Clay (Clay is not connected yet)'}>
            <ClayMark /><span>{busy ? 'Searching…' : hasPeople ? 'Find more people' : 'Find people'}</span>
          </button>}
      {!waiting && !msg && status === 'not_found' && <span className="muted" style={{ fontSize: 12 }}>Clay found no people last time.</span>}
      {msg && <span className="muted" style={{ fontSize: 12 }}>{msg}</span>}
      {!clay && needsSetup && <span className="clay-wait">Clay is not connected – <a href={`/t/${slug}/settings#clay`}>connect it in Settings</a></span>}
      {err && <span className="email-err">{err}</span>}
    </div>
  );
}
