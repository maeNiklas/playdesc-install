'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { saveContactEmail } from '../t/[slug]/contact-actions';
import { ClayFind } from './ClayFind';

/** Visar kontaktens e-post med möjlighet att lägga till den (om den saknas), hämta den via Clay, eller ändra den. */
export function ContactEmailField({ slug, contactId, email, compact = false, clay = false, lookupStatus = null, lookupAt = null }: {
  slug: string; contactId: string; email: string | null; compact?: boolean;
  /** Clay är anslutet (knappen visas alltid; utan anslutning leder den till inställningarna). */
  clay?: boolean; lookupStatus?: string | null; lookupAt?: string | null;
}) {
  const router = useRouter();
  const [current, setCurrent] = useState(email);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(email ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { setCurrent(email); setValue(email ?? ''); }, [email]);
  const onFound = useCallback((v: string) => setCurrent(v), []);

  async function save() {
    setBusy(true); setErr('');
    const r = await saveContactEmail(slug, contactId, value);
    setBusy(false);
    if ('error' in r && r.error) return setErr(r.error);
    setCurrent((r as any).email ?? null); setEditing(false);
    router.refresh();
  }

  if (editing) {
    return (
      <form className="email-edit" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save(); }}>
        <input type="email" autoFocus value={value} placeholder="name@company.com" aria-label="Email address"
          onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setEditing(false)} />
        <button className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        <button type="button" className="btn" onClick={() => { setEditing(false); setValue(current ?? ''); setErr(''); }}>Cancel</button>
        {err && <span className="email-err">{err}</span>}
      </form>
    );
  }
  if (!current) {
    return (
      <span className="email-missing" onClick={(e) => e.stopPropagation()}>
        <ClayFind slug={slug} contactId={contactId} kind="email" clay={clay} status={lookupStatus} at={lookupAt} onFound={onFound} />
        <button type="button" className="email-pen show" aria-label="Add email manually" title="Add email manually" onClick={() => setEditing(true)}>✎</button>
      </span>
    );
  }
  return (
    <span className="email-view">
      <a href={`mailto:${current}`} title={current} onClick={(e) => e.stopPropagation()}>{compact ? '✉ ' : ''}{current}</a>
      <button type="button" className="email-pen" aria-label="Edit email" title="Edit email" onClick={(e) => { e.stopPropagation(); setEditing(true); }}>✎</button>
    </span>
  );
}
