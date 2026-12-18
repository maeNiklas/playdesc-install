'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { saveContactLinkedIn } from '../t/[slug]/contact-actions';
import { ClayFind } from './ClayFind';

/** LinkedIn-länk för en person, en Clay-knapp som hämtar den när den saknas, och en penna för att ändra den för hand. */
export function ContactLinkedInField({ slug, contactId, url, label = 'Profile', clay = false, lookupStatus = null, lookupAt = null }: {
  slug: string; contactId: string; url: string | null; label?: string;
  clay?: boolean; lookupStatus?: string | null; lookupAt?: string | null;
}) {
  const router = useRouter();
  const [current, setCurrent] = useState(url);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(url ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { setCurrent(url); setValue(url ?? ''); }, [url]);
  const onFound = useCallback((v: string) => { setCurrent(v); setValue(v); }, []);

  async function save() {
    setBusy(true); setErr('');
    const r = await saveContactLinkedIn(slug, contactId, value);
    setBusy(false);
    if ('error' in r && r.error) return setErr(r.error);
    const v = (r as any).url ?? null;
    setCurrent(v); setValue(v ?? ''); setEditing(false);
    router.refresh();
  }

  if (editing) {
    return (
      <form className="email-edit" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save(); }}>
        <input type="text" autoFocus value={value} placeholder="https://www.linkedin.com/in/name" aria-label="LinkedIn profile address"
          onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setEditing(false)} />
        <button className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        <button type="button" className="btn" onClick={() => { setEditing(false); setValue(current ?? ''); setErr(''); }}>Cancel</button>
        {err && <span className="email-err">{err}</span>}
      </form>
    );
  }
  const pen = (
    <button type="button" className={`email-pen${current ? '' : ' show'}`} aria-label={current ? 'Edit LinkedIn profile' : 'Add LinkedIn profile manually'}
      title={current ? 'Edit LinkedIn profile' : 'Add LinkedIn profile manually'} onClick={(e) => { e.stopPropagation(); setEditing(true); }}>✎</button>
  );
  if (current) {
    return (
      <span className="email-view">
        <a href={current} target="_blank" rel="noreferrer" title={current} onClick={(e) => e.stopPropagation()}>{label}</a>
        {pen}
      </span>
    );
  }
  return (
    <span className="email-missing" onClick={(e) => e.stopPropagation()}>
      <ClayFind slug={slug} contactId={contactId} kind="linkedin" clay={clay} status={lookupStatus} at={lookupAt} onFound={onFound} />
      {pen}
    </span>
  );
}
