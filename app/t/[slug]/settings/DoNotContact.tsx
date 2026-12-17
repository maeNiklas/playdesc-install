'use client';

import { useActionState, useEffect, useRef } from 'react';
import { addDoNotContact, removeDoNotContact } from './actions';

type Entry = { id: string; first_name: string | null; last_name: string | null; company_name: string | null; email: string | null; linkedin_url: string | null; reason: string; created_by: string | null; created_at: string };

export function DoNotContact({ slug, entries }: { slug: string; entries: Entry[] }) {
  const [state, action, pending] = useActionState(addDoNotContact.bind(null, slug), null as null | { ok?: string; error?: string });
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => { if (state?.ok) form.current?.reset(); }, [state]);
  return (
    <>
      <div className="card">
        <h2>Do not contact</h2>
        <p className="muted" style={{ margin: 0 }}>
          People who should never be contacted. They can still show up in signals and lists, but get a block icon – hover it to see why.
          A person matches on email, LinkedIn profile, or first + last name (and company, if you enter one).
        </p>
        <form ref={form} action={action} className="form dnc-form">
          <div className="dnc-grid">
            <label>First name<input name="first_name" autoComplete="off" /></label>
            <label>Last name<input name="last_name" autoComplete="off" /></label>
            <label>Company name<input name="company_name" autoComplete="off" /></label>
            <label>Email<input name="email" type="email" autoComplete="off" placeholder="name@company.com" /></label>
            <label className="dnc-wide">LinkedIn URL<input name="linkedin_url" autoComplete="off" placeholder="https://www.linkedin.com/in/…" /></label>
            <label className="dnc-wide">Reason – why they should not be contacted<textarea name="reason" rows={2} required placeholder="E.g. asked not to be contacted, existing partner, competitor…" /></label>
          </div>
          <div><button className="btn-primary" disabled={pending}>{pending ? 'Adding…' : 'Add to do-not-contact list'}</button></div>
          {state?.ok && <div className="notice">{state.ok}</div>}
          {state?.error && <div className="notice err">{state.error}</div>}
        </form>
      </div>
      <div className="card">
        <h2>On the list ({entries.length})</h2>
        {entries.length === 0 ? <p className="muted" style={{ margin: 0 }}>No one yet.</p> : (
          <div className="preview">
            <table className="plain">
              <thead><tr><th>Name</th><th>Company</th><th>Email</th><th>LinkedIn</th><th>Reason</th><th>Added</th><th></th></tr></thead>
              <tbody>
                {entries.map((e) => (
                  <tr key={e.id}>
                    <td>{[e.first_name, e.last_name].filter(Boolean).join(' ') || '–'}</td>
                    <td>{e.company_name || '–'}</td>
                    <td>{e.email || '–'}</td>
                    <td>{e.linkedin_url ? <a href={e.linkedin_url} target="_blank" rel="noreferrer">Profile</a> : '–'}</td>
                    <td style={{ maxWidth: 320 }}>{e.reason}</td>
                    <td className="muted" style={{ whiteSpace: 'nowrap' }}>{new Date(e.created_at).toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' })}{e.created_by ? ` · ${e.created_by}` : ''}</td>
                    <td>
                      <form action={removeDoNotContact.bind(null, slug, e.id)}>
                        <button className="btn" onClick={(ev) => { if (!window.confirm('Remove from the do-not-contact list?')) ev.preventDefault(); }}>Remove</button>
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
