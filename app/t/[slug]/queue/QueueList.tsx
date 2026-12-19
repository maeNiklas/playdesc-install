'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import type { QueueItem } from '@/lib/outreach-queue';
import { launchOutreach, prepareOutreach, skipPerson, type Prepared } from './actions';

type Mailbox = { id: string; address: string; isDefault: boolean };
const initials = (n: string) => n.split(/\s+/).map((w) => w[0]).filter(Boolean).slice(0, 2).join('').toUpperCase();
function ago(iso: string) {
  const d = Math.round((Date.now() - new Date(iso).getTime()) / 86_400_000);
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d < 30 ? `${d} d ago` : new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

export function QueueList({ slug, items, companies, sort, mode, aiEnabled, mailboxes }: {
  slug: string; items: QueueItem[]; companies: number; sort: 'hot' | 'latest'; mode: 'sequence' | 'separate'; aiEnabled: boolean; mailboxes: Mailbox[];
}) {
  const [gone, setGone] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<string | null>(null);
  const left = items.filter((i) => !gone[i.contactId]).length;
  return (
    <>
      <div className="muted" style={{ fontSize: 12.5, margin: '0 0 8px' }}>{left} {left === 1 ? 'person' : 'people'} at {companies} compan{companies === 1 ? 'y' : 'ies'} with active signals · sorted by {sort === 'hot' ? 'how hot the signals are' : 'the latest signal'}</div>
      <div className="oq-list">
        {items.map((it, i) => gone[it.contactId]
          ? <div key={it.contactId} className="oq-row oq-gone"><span className="muted">{gone[it.contactId]}</span></div>
          : <Row key={it.contactId} rank={i + 1} slug={slug} it={it} mode={mode} aiEnabled={aiEnabled} mailboxes={mailboxes}
              open={open === it.contactId} onToggle={() => setOpen(open === it.contactId ? null : it.contactId)}
              onDone={(msg) => { setGone((g) => ({ ...g, [it.contactId]: msg })); setOpen(null); }} />)}
      </div>
    </>
  );
}

function Row({ rank, slug, it, mode, aiEnabled, mailboxes, open, onToggle, onDone }: {
  rank: number; slug: string; it: QueueItem; mode: 'sequence' | 'separate'; aiEnabled: boolean; mailboxes: Mailbox[];
  open: boolean; onToggle: () => void; onDone: (msg: string) => void;
}) {
  const [prep, setPrep] = useState<Prepared | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [syncing, startSync] = useTransition();
  const sync = () => {
    if (!open) onToggle();
    setErr(null);
    startSync(async () => {
      const r = await prepareOutreach(slug, it.contactId);
      if ('error' in r) setErr(r.error); else setPrep(r);
    });
  };
  const skip = async () => {
    if (!window.confirm(`Skip ${it.name} for 30 days?`)) return;
    const r = await skipPerson(slug, it.contactId);
    if (r.error) setErr(r.error); else onDone(`${it.name} skipped for 30 days.`);
  };
  return (
    <div className={`oq-row ${open ? 'open' : ''}`}>
      <div className="oq-main">
        <span className="oq-rank">{rank}</span>
        <span className="oq-av">{initials(it.name)}</span>
        <div className="oq-who">
          <div className="oq-name"><b>{it.name}</b>{it.title && <span className="muted"> · {it.title}</span>}</div>
          <div className="oq-co"><Link href={`/t/${slug}/companies/${it.companyId}`}>{it.company}</Link>{it.fitGrade && <span className="oq-grade">ICP {it.fitGrade}</span>}
            <span className={`oq-ch ${it.email ? '' : 'off'}`} title={it.email ? 'Has an email address' : 'No email address'}>✉</span>
            <span className={`oq-ch li ${it.linkedin ? '' : 'off'}`} title={it.linkedin ? 'Has a LinkedIn profile' : 'No LinkedIn profile'}>in</span>
          </div>
        </div>
        <div className="oq-why">
          <span className={`oq-tag ${it.personal ? 'p' : ''}`}>{it.personal ? 'About them' : 'Company'}</span>
          <span className="oq-why-t" title={it.why}>{it.why}</span>
          <span className="muted oq-when">{ago(it.whyAt)}{it.more > 0 ? ` · +${it.more} more` : ''}</span>
        </div>
        <div className="oq-acts">
          <button className="btn-primary" onClick={sync} disabled={syncing || !aiEnabled} title={aiEnabled ? 'Fetch the background and suggest messages' : 'Connect an AI under Settings first'}>{syncing ? 'Syncing…' : prep ? '↻ Sync' : '⟳ Sync'}</button>
          {prep && <button className="btn" onClick={onToggle}>{open ? 'Hide' : 'Show'}</button>}
          <button className="btn oq-skip" onClick={skip} title="Skip for 30 days">✕</button>
        </div>
      </div>
      {open && (
        <div className="oq-detail">
          {syncing && <div className="muted" style={{ fontSize: 13 }}>Checking CRM, your mailbox, LinkedIn, the web and playdesc (reused if less than 48 hours old), then writing the messages – this can take up to a minute.</div>}
          {err && <div className="notice err" style={{ margin: 0 }}>{err}</div>}
          {prep && !syncing && <Composer slug={slug} it={it} prep={prep} mode={mode} mailboxes={mailboxes} onDone={onDone} />}
        </div>
      )}
    </div>
  );
}

function Composer({ slug, it, prep, mode, mailboxes, onDone }: { slug: string; it: QueueItem; prep: Prepared; mode: 'sequence' | 'separate'; mailboxes: Mailbox[]; onDone: (msg: string) => void }) {
  const [email, setEmail] = useState(prep.email);
  const [li, setLi] = useState(prep.linkedin);
  const [mailbox, setMailbox] = useState(mailboxes.find((m) => m.isDefault)?.id ?? mailboxes[0]?.id ?? '');
  const [busy, start] = useTransition();
  const [msg, setMsg] = useState<{ ok?: string; error?: string } | null>(null);
  const [sentEmail, setSentEmail] = useState(false);
  const [sentLi, setSentLi] = useState(false);
  const r = prep.research;
  const both = Boolean(email && li);
  const seq = mode === 'sequence' && both;
  const go = (channels: ('email' | 'linkedin')[]) => start(async () => {
    setMsg(null);
    const res = await launchOutreach(slug, { contactId: it.contactId, channels, mailboxId: mailbox || null, email, linkedin: li });
    setMsg(res);
    if (res.ok) {
      const e = channels.includes('email') || sentEmail, l = channels.includes('linkedin') || sentLi;
      setSentEmail(e); setSentLi(l);
      if ((!email || e) && (!li || l)) onDone(`✓ ${res.ok}`);
    }
  });
  const liNoteLabel = prep.liConnected ? null : 'Connection note';
  return (
    <div className="oq-comp">
      {r ? (
        <div className={`oq-research ${r.verdict}`}>
          <b>{r.verdict === 'go' ? '✓ Go' : r.verdict === 'caution' ? '⚠ Caution' : '⛔ Stop'}</b> {r.headline}
          <span className="muted"> · research {r.ran ? 'just now' : `from ${new Date(r.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`} · <Link href={`/t/${slug}/companies/${it.companyId}`}>full research →</Link></span>
        </div>
      ) : prep.researchError ? <div className="muted" style={{ fontSize: 12.5 }}>Research could not be fetched ({prep.researchError}) – the messages are based on the signals only.</div> : null}

      {seq && (
        <div className="oq-plan">
          <span className="oq-step">1 · ✉ Email {prep.emailAlreadySent ? '' : 'now (within your sending hours)'}</span><span className="oq-arrow">→</span>
          <span className="oq-step">2 · in LinkedIn {prep.liConnected ? 'message' : 'connection request'} {prep.linkedinAfterDays} day{prep.linkedinAfterDays === 1 ? '' : 's'} later</span>
          {!prep.liConnected && <><span className="oq-arrow">→</span><span className="oq-step">3 · message after they accept</span></>}
        </div>
      )}

      <div className={`oq-drafts ${both ? 'two' : ''}`}>
        {email && (
          <div className={`oq-draft ${sentEmail ? 'done' : ''}`}>
            <div className="oq-dh"><b>✉ Email</b>{sentEmail && <span className="oq-done">✓ handled</span>}</div>
            <input value={email.subject} onChange={(e) => setEmail({ ...email, subject: e.target.value })} disabled={sentEmail} aria-label="Subject" />
            <textarea rows={9} value={email.body} onChange={(e) => setEmail({ ...email, body: e.target.value })} disabled={sentEmail} aria-label="Email body" />
            {mailboxes.length > 1 && !sentEmail && (
              <label className="muted" style={{ fontSize: 12 }}>From <select value={mailbox} onChange={(e) => setMailbox(e.target.value)}>{mailboxes.map((m) => <option key={m.id} value={m.id}>{m.address}</option>)}</select></label>
            )}
            {!seq && !sentEmail && <button className="btn-primary" disabled={busy} onClick={() => go(['email'])}>{busy ? 'Sending…' : '✉ Send email'}</button>}
          </div>
        )}
        {li && (
          <div className={`oq-draft ${sentLi ? 'done' : ''}`}>
            <div className="oq-dh"><b><span className="oq-ch li">in</span> LinkedIn</b>{prep.liConnected && <span className="muted"> · already connected</span>}{sentLi && <span className="oq-done">✓ queued</span>}</div>
            {liNoteLabel && <><label className="oq-lbl">{liNoteLabel} <span className="muted">({li.note.length}/300)</span></label>
              <textarea rows={3} maxLength={300} value={li.note} onChange={(e) => setLi({ ...li, note: e.target.value })} disabled={sentLi} /></>}
            <label className="oq-lbl">{prep.liConnected ? 'Message' : 'Message after they accept'}</label>
            <textarea rows={5} value={li.message} onChange={(e) => setLi({ ...li, message: e.target.value })} disabled={sentLi} />
            {li.refersToEmail && (
              <details className="oq-alt">
                <summary>Refers to the email – version used if no email has gone out by then</summary>
                {liNoteLabel && <textarea rows={3} maxLength={300} value={li.noteNoEmail} onChange={(e) => setLi({ ...li, noteNoEmail: e.target.value })} disabled={sentLi} aria-label="Connection note without email reference" />}
                <textarea rows={4} value={li.messageNoEmail} onChange={(e) => setLi({ ...li, messageNoEmail: e.target.value })} disabled={sentLi} aria-label="Message without email reference" />
              </details>
            )}
            {!seq && !sentLi && <button className="btn-primary" disabled={busy} onClick={() => go(['linkedin'])}>{busy ? 'Adding…' : 'in Add to LinkedIn queue'}</button>}
          </div>
        )}
      </div>

      {seq && !(sentEmail && sentLi) && (
        <div className="oq-go">
          <button className="btn-primary" disabled={busy} onClick={() => {
            if (!window.confirm(`Start the sequence to ${it.name}?\n\n1. The email goes out now (or at the next allowed time).\n2. The LinkedIn ${prep.liConnected ? 'message' : 'connection request'} is queued for ${prep.linkedinAfterDays} day(s) later${li?.refersToEmail ? ' – it mentions the email only if the email has actually been sent by then' : ''}.`)) return;
            go(['email', 'linkedin']);
          }}>{busy ? 'Starting…' : '▶ Start sequence'}</button>
          <span className="muted" style={{ fontSize: 12 }}>Follows your sending rules (days, times and limits).</span>
        </div>
      )}
      {msg?.error && <div className="notice err" style={{ margin: 0 }}>{msg.error}</div>}
      {msg?.ok && <div className="notice" style={{ margin: 0 }}>✓ {msg.ok}</div>}
    </div>
  );
}
