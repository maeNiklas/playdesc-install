'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { setCompanyQuarantine } from '../t/[slug]/companies/actions';

/** Knapp som lägger ett bolag i karantän (med anledning) eller tar bort karantänen. */
export function QuarantineButton({ slug, companyId, name, quarantined }: { slug: string; companyId: string; name: string; quarantined: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const [busy, start] = useTransition();

  const run = (r: string | null) => start(async () => {
    setErr('');
    const res = await setCompanyQuarantine(slug, companyId, r);
    if (res.error) return setErr(res.error);
    setOpen(false); setReason('');
    router.refresh();
  });

  if (quarantined) {
    return <button className="btn" disabled={busy} onClick={() => confirm(`Lift the quarantine for ${name}? People there can be contacted again.`) && run(null)}>{busy ? 'Lifting…' : 'Lift quarantine'}</button>;
  }
  return (
    <span className="quar-pop-wrap">
      <button className="btn quar-btn" onClick={() => setOpen((o) => !o)} aria-expanded={open} title="Nobody at the company is contacted until you lift it">⛔ Quarantine</button>
      {open && (
        <form className="quar-pop" onSubmit={(e) => { e.preventDefault(); run(reason); }}>
          <label>Why should nobody at {name} be contacted?
            <textarea autoFocus required rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Ongoing procurement – we are not allowed to contact them until it is done" onKeyDown={(e) => e.key === 'Escape' && setOpen(false)} />
          </label>
          {err && <div className="email-err">{err}</div>}
          <div className="acts">
            <button className="btn-danger" disabled={busy || !reason.trim()}>{busy ? 'Saving…' : 'Put in quarantine'}</button>
            <button type="button" className="btn" onClick={() => setOpen(false)}>Cancel</button>
          </div>
          <div className="muted" style={{ fontSize: 11 }}>Blocks emails, LinkedIn messages and call lists for everyone at the company.</div>
        </form>
      )}
    </span>
  );
}
