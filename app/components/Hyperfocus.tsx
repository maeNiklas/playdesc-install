'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import { addHyperfocusCompanies, deleteCompanyNote, listCompanyNotes, saveCompanyNote, setHyperfocus, type CompanyNote } from '../t/[slug]/companies/focus-actions';

/** Slår av och på hyperfokus. compact = bara stjärnan, för tabellrader. */
export function HyperfocusButton({ slug, companyId, name, on, compact = false }: { slug: string; companyId: string; name: string; on: boolean; compact?: boolean }) {
  const router = useRouter();
  const [state, setState] = useState(on);
  const [err, setErr] = useState('');
  const [busy, start] = useTransition();
  useEffect(() => setState(on), [on]);
  const toggle = () => {
    const next = !state;
    setState(next); setErr('');
    start(async () => {
      const r = await setHyperfocus(slug, [companyId], next).catch((e) => ({ error: String(e?.message ?? e) }));
      if (r.error) { setState(!next); setErr(r.error); return; }
      router.refresh();
    });
  };
  const label = state ? `Remove hyperfocus from ${name}` : `Put hyperfocus on ${name}`;
  return (
    <>
      <button type="button" className={`${compact ? 'hf-star' : 'btn hf-btn'}${state ? ' on' : ''}`} onClick={toggle} disabled={busy} aria-pressed={state} aria-label={label}
        title={state ? 'In hyperfocus – click to remove' : 'Hyperfocus: watch this company more closely than others'}>
        {compact ? (state ? '★' : '☆') : state ? '★ In hyperfocus' : '☆ Add to hyperfocus'}
      </button>
      {err && <span className="err-text" role="alert" style={{ fontSize: 12 }}>{err}</span>}
    </>
  );
}

/** Lägg till flera bolag i hyperfokus på en gång, även sådana som inte finns i playdesc än. */
export function AddHyperfocus({ slug }: { slug: string }) {
  const router = useRouter();
  const [text, setText] = useState('');
  const [msg, setMsg] = useState<{ text: string; err?: boolean } | null>(null);
  const [busy, start] = useTransition();
  return (
    <form className="hf-add" onSubmit={(e) => { e.preventDefault(); start(async () => {
      setMsg(null);
      const r = await addHyperfocusCompanies(slug, text).catch((x) => ({ error: String(x?.message ?? x), count: 0 }));
      if (r.error) setMsg({ text: `${r.count ? `${r.count} added. ` : ''}${r.error}`, err: true });
      else { setMsg({ text: `${r.count} ${r.count === 1 ? 'company is' : 'companies are'} now in hyperfocus.` }); setText(''); }
      router.refresh();
    }); }}>
      <label>Add companies to hyperfocus
        <textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder={'One per line – a name or a website, e.g. spotify.com'} /></label>
      <button className="btn-primary" disabled={busy || !text.trim()}>{busy ? 'Adding…' : '★ Add'}</button>
      <span className={msg?.err ? 'err-text' : 'muted'} role="status">{msg?.text ?? 'Companies that are not in playdesc yet are created.'}</span>
    </form>
  );
}

const when = (d: string) => new Date(d).toLocaleString('en-GB', { timeZone: 'Europe/Stockholm', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Interna anteckningar om bolaget. Utan initial hämtas de när rutan visas. */
export function CompanyNotes({ slug, companyId, initial }: { slug: string; companyId: string; initial?: CompanyNote[] }) {
  const [notes, setNotes] = useState<CompanyNote[] | null>(initial ?? null);
  const [text, setText] = useState('');
  const [edit, setEdit] = useState<{ id: string; body: string } | null>(null);
  const [err, setErr] = useState('');
  const [busy, start] = useTransition();
  useEffect(() => {
    if (initial) return;
    let live = true;
    setNotes(null); setText(''); setEdit(null); setErr('');
    listCompanyNotes(slug, companyId).then((r) => { if (!live) return; setNotes(r.notes); if (r.error) setErr(r.error); }).catch(() => { if (live) { setNotes([]); setErr('Could not load the notes.'); } });
    return () => { live = false; };
  }, [slug, companyId, initial]);

  const run = (fn: () => Promise<void>) => start(async () => { setErr(''); try { await fn(); } catch (e: any) { setErr(String(e?.message ?? e)); } });
  const add = () => run(async () => {
    const r = await saveCompanyNote(slug, companyId, text);
    if (r.error || !r.note) return setErr(r.error ?? 'Could not save.');
    setNotes((n) => [r.note!, ...(n ?? [])]); setText('');
  });
  const save = () => run(async () => {
    if (!edit) return;
    const r = await saveCompanyNote(slug, companyId, edit.body, edit.id);
    if (r.error || !r.note) return setErr(r.error ?? 'Could not save.');
    setNotes((n) => (n ?? []).map((x) => (x.id === r.note!.id ? r.note! : x))); setEdit(null);
  });
  const remove = (id: string) => { if (confirm('Delete this note?')) run(async () => {
    const r = await deleteCompanyNote(slug, companyId, id);
    if (r.error) return setErr(r.error);
    setNotes((n) => (n ?? []).filter((x) => x.id !== id));
  }); };

  return (
    <div className="hf-notes">
      <textarea rows={3} maxLength={5000} value={text} aria-label="New note" placeholder="Write a note – what is going on, who matters, what to watch for…" onChange={(e) => setText(e.target.value)} />
      <div className="acts" style={{ alignItems: 'center' }}>
        <button type="button" className="btn-primary" disabled={busy || !text.trim()} onClick={add}>Save note</button>
        <span className="muted" style={{ fontSize: 12 }}>Visible to your whole team. Notes are not sent to the AI or the CRM.</span>
      </div>
      {err && <div className="notice err" role="alert">{err}</div>}
      {notes === null ? <p className="muted" style={{ margin: 0 }}>Loading notes…</p> : notes.map((n) => (
        <article key={n.id} className="hf-note">
          {edit?.id === n.id ? (
            <>
              <textarea rows={4} maxLength={5000} value={edit.body} aria-label="Edit note" onChange={(e) => setEdit({ id: n.id, body: e.target.value })} />
              <div className="acts"><button type="button" className="btn-primary" disabled={busy || !edit.body.trim()} onClick={save}>Save</button><button type="button" className="btn" onClick={() => setEdit(null)}>Cancel</button></div>
            </>
          ) : (
            <>
              <p>{n.body}</p>
              <footer>
                <span>{when(n.created_at)}{n.created_by ? ` · ${n.created_by}` : ''}{n.updated_at ? ` · edited ${when(n.updated_at)}` : ''}</span>
                <span><button type="button" className="linkbtn" onClick={() => setEdit({ id: n.id, body: n.body })}>Edit</button>{' '}<button type="button" className="linkbtn" disabled={busy} onClick={() => remove(n.id)}>Delete</button></span>
              </footer>
            </>
          )}
        </article>
      ))}
    </div>
  );
}
