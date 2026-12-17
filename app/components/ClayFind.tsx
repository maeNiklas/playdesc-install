'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { checkWithClay, findWithClay } from '../t/[slug]/contact-actions';

const PENDING_MAX_MS = 30 * 60 * 1000;
const LABEL = { email: 'Email', linkedin: 'LinkedIn' } as const;
const WHAT = { email: 'email', linkedin: 'LinkedIn profile' } as const;

/** Clay-knapp som hämtar e-post eller LinkedIn-URL för en person. Visar väntläge tills Clay svarar. */
export function ClayFind({ slug, contactId, kind, clay, status = null, at = null, onFound }: {
  slug: string; contactId: string; kind: 'email' | 'linkedin'; clay: boolean;
  status?: string | null; at?: string | null; onFound?: (value: string) => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [requestedAt, setRequestedAt] = useState<number | null>(null);
  const [missed, setMissed] = useState(false);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [err, setErr] = useState('');

  const serverPending = status === 'pending' && at && Date.now() - new Date(at).getTime() < PENDING_MAX_MS;
  const waiting = Boolean(serverPending) || (requestedAt !== null && Date.now() - requestedAt < PENDING_MAX_MS);

  useEffect(() => {
    if (!waiting) return;
    let n = 0;
    const t = setInterval(async () => {
      n += 1;
      const r = await checkWithClay(slug, contactId, kind).catch(() => null);
      if (r && r.status !== 'pending') {
        clearInterval(t); setRequestedAt(null);
        if (r.value) onFound?.(r.value); else setMissed(true);
      }
      router.refresh();
      if (n >= 60) clearInterval(t);
    }, 6000);
    return () => clearInterval(t);
  }, [waiting, router, slug, contactId, kind, onFound]);

  async function ask() {
    if (!clay) return setNeedsSetup(true);
    setBusy(true); setErr('');
    const r = await findWithClay(slug, contactId, kind);
    setBusy(false);
    if ('error' in r && r.error) return setErr(r.error);
    const res = r as { status?: string; value?: string | null };
    if (res.value) { setMissed(false); onFound?.(res.value); }
    else if (res.status && res.status !== 'pending') setMissed(true);
    else { setMissed(false); setRequestedAt(Date.now()); }
    router.refresh();
  }

  const lastMiss = !waiting && (missed || status === 'not_found');
  return (
    <span className="clay-find" onClick={(e) => e.stopPropagation()}>
      {waiting
        ? <span className="clay-wait" title={`Clay is looking up the ${WHAT[kind]}. It appears here automatically.`}><ClayMark spin /> {LABEL[kind]}…</span>
        : <button type="button" className="clay-btn" disabled={busy} onClick={ask} aria-label={`Find ${WHAT[kind]} with Clay`}
            title={!clay ? `Find ${WHAT[kind]} with Clay (Clay is not connected yet)` : lastMiss ? `Clay did not find a ${WHAT[kind]} last time – click to try again` : `Find ${WHAT[kind]} with Clay`}>
            <ClayMark /><span>{busy ? 'Searching…' : lastMiss ? `${LABEL[kind]}: not found` : LABEL[kind]}</span>
          </button>}
      {!clay && needsSetup && <span className="clay-wait">Clay is not connected – <a href={`/t/${slug}/settings#clay`}>connect it in Settings</a></span>}
      {err && <span className="email-err">{err}</span>}
    </span>
  );
}

/** Clay-loggan. */
export function ClayMark({ spin = false }: { spin?: boolean }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img className={`clay-mark${spin ? ' pulse' : ''}`} src="/brand/clay.jpg" alt="Clay" width={20} height={20} />;
}
