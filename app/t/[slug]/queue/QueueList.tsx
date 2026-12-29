'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, useTransition, type ReactNode } from 'react';
import { Layer } from '../../../components/Layer';
import { MessageFocus } from '../../../components/MessageFocus';
import type { QueueItem } from '@/lib/outreach-queue';
import { launchOutreach, prepareOutreach, queueDetails, skipPerson, type Prepared, type QueueDetails } from './actions';

type Mailbox = { id: string; address: string; isDefault: boolean };
type Tab = 'person' | 'company' | 'signal';
const initials = (n: string) => n.split(/\s+/).map((w) => w[0]).filter(Boolean).slice(0, 2).join('').toUpperCase();
function ago(iso: string) {
  const d = Math.round((Date.now() - new Date(iso).getTime()) / 86_400_000);
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d < 30 ? `${d} days ago` : new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** En person i taget: välj att gå vidare utan åtgärd, synka och skapa outreach, eller hoppa över. */
export function QueueList({ slug, items, companies, sort, mode, aiEnabled, mailboxes }: {
  slug: string; items: QueueItem[]; companies: number; sort: 'hot' | 'latest'; mode: 'sequence' | 'separate'; aiEnabled: boolean; mailboxes: Mailbox[];
}) {
  const [list, setList] = useState(items);
  const [idx, setIdx] = useState(0);
  const [prep, setPrep] = useState<Record<string, Prepared>>({});
  const [flash, setFlash] = useState<string | null>(null);
  const [info, setInfo] = useState<Tab | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [syncing, startSync] = useTransition();
  const it = list[Math.min(idx, list.length - 1)];
  const go = useCallback((d: number) => { setErr(null); setFlash(null); setIdx((i) => Math.max(0, Math.min(list.length - 1, i + d))); }, [list.length]);

  // ← → bläddrar (inte när man skriver i ett fält eller har lagret öppet).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (info || document.querySelector('.layer') || /input|textarea|select/i.test(t.tagName) || t.isContentEditable) return;
      if (e.key === 'ArrowRight') go(1);
      if (e.key === 'ArrowLeft') go(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, info]);

  const remove = (msg: string) => {
    setList((l) => l.filter((x) => x.contactId !== it.contactId));
    setIdx((i) => Math.min(i, list.length - 2));
    setFlash(msg); setErr(null);
  };
  const sync = () => {
    setErr(null); setFlash(null);
    startSync(async () => {
      const r = await prepareOutreach(slug, it.contactId);
      if ('error' in r) setErr(r.error); else setPrep((m) => ({ ...m, [it.contactId]: r }));
    });
  };
  const skip = async () => {
    if (!window.confirm(`Skip ${it.name} for 30 days? They leave the queue and come back after that.`)) return;
    const r = await skipPerson(slug, it.contactId);
    if (r.error) setErr(r.error); else remove(`${it.name} skipped for 30 days.`);
  };

  if (!it) return <div className="card oq-empty"><b>All done 🎉</b><p className="muted">{flash ?? 'Nobody left in the queue.'}</p></div>;
  const p = prep[it.contactId];
  const next = list[idx + 1];
  return (
    <div className={`oq-focus ${p ? 'writing' : ''}`}>
      <div className="oq-nav">
        <button className="btn" onClick={() => go(-1)} disabled={idx === 0} aria-label="Previous person">←</button>
        <span className="oq-count"><b>{idx + 1}</b> of {list.length}</span>
        <button className="btn" onClick={() => go(1)} disabled={idx >= list.length - 1} aria-label="Next person">→</button>
        <span className="muted oq-navhint">{companies} companies with active signals · {sort === 'hot' ? 'hottest first' : 'latest first'} · use ← → to browse</span>
      </div>
      {flash && <div className="notice" style={{ margin: 0 }}>{flash}</div>}

      <div className="oq-card" key={it.contactId}>
        <div className="oq-top">
          <span className="oq-av big">{initials(it.name)}</span>
          <div style={{ minWidth: 0 }}>
            <h2 className="oq-person">{it.name}</h2>
            <div className="muted oq-sub">{it.title ?? 'Title unknown'} · <b style={{ color: 'inherit' }}>{it.company}</b>{it.focus && <span className="dir-tag focus" style={{ marginLeft: 6 }}>★ Hyperfocus</span>}{it.fitGrade && <span className="oq-grade">ICP {it.fitGrade}</span>}</div>
            <div className="oq-chans">
              <span className={`oq-ch ${it.email ? '' : 'off'}`}>✉</span><span className="muted">{it.email ? 'Email' : 'No email'}</span>
              <span className={`oq-ch li ${it.linkedin ? '' : 'off'}`}>in</span><span className="muted">{it.linkedin ? 'LinkedIn' : 'No LinkedIn'}</span>
            </div>
          </div>
        </div>

        <div className="oq-whybox">
          <div className="oq-whylabel"><span className={`oq-tag ${it.personal ? 'p' : ''}`}>{it.personal ? 'About them' : 'About the company'}</span><span className="muted">{ago(it.whyAt)}{it.more > 0 ? ` · ${it.more} more signal${it.more > 1 ? 's' : ''}` : ''}</span></div>
          <div className="oq-whytext">{it.why}</div>
        </div>

        <div className="oq-links">
          <button className="oq-link" onClick={() => setInfo('person')}>👤 Person</button>
          <button className="oq-link" onClick={() => setInfo('company')}>🏢 Company</button>
          <button className="oq-link" onClick={() => setInfo('signal')}>⚡ Signals</button>
          <span className="muted" style={{ fontSize: 12 }}>full information</span>
        </div>

        {!p && (
          <div className="oq-choices">
            <button className="btn-primary oq-big" onClick={sync} disabled={syncing || !aiEnabled} title={aiEnabled ? '' : 'Connect an AI under Settings first'}>
              {syncing ? 'Syncing and writing…' : '⟳ Sync & create outreach'}
            </button>
            <button className="btn oq-big" onClick={() => go(1)} disabled={syncing || idx >= list.length - 1}>Leave for now · next →</button>
            <button className="btn oq-quiet" onClick={skip} disabled={syncing}>Skip 30 days</button>
          </div>
        )}
        {syncing && <div className="muted" style={{ fontSize: 13 }}>Checking CRM, your mailbox, LinkedIn, the web and playdesc (reused if less than 48 hours old), then writing the messages – this can take up to a minute.</div>}
        {err && <div className="notice err" style={{ margin: 0 }}>{err}</div>}
        {p && !syncing && (
          <>
            <Composer key={p.preparedAt} slug={slug} it={it} prep={p} mode={mode} mailboxes={mailboxes} onDone={(m) => remove(m)} />
            <div className="oq-after">
              <button className="btn" onClick={sync}>↻ Sync again</button>
              <button className="btn" onClick={() => go(1)} disabled={idx >= list.length - 1}>Leave for now · next →</button>
              <button className="btn oq-quiet" onClick={skip}>Skip 30 days</button>
            </div>
          </>
        )}
      </div>
      {next && <div className="muted oq-upnext">Up next: <b>{next.name}</b> · {next.company}</div>}
      {info && <Info slug={slug} it={it} tab={info} setTab={setInfo} onClose={() => setInfo(null)} />}
    </div>
  );
}

/** Lagret med allt om personen, företaget och signalerna. */
function Info({ slug, it, tab, setTab, onClose }: { slug: string; it: QueueItem; tab: Tab; setTab: (t: Tab) => void; onClose: () => void }) {
  const [d, setD] = useState<QueueDetails | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { queueDetails(slug, it.contactId).then((r) => ('error' in r ? setErr(r.error) : setD(r))); }, [slug, it.contactId]);
  const close = useCallback(onClose, [onClose]);
  const row = (k: string, v: ReactNode) => v ? <><dt>{k}</dt><dd>{v}</dd></> : null;
  return (
    <Layer title={`${it.name} · ${it.company}`} subtitle={it.title ?? undefined} onClose={close}>
      <div className="oq-tabs" role="tablist">
        {(['person', 'company', 'signal'] as Tab[]).map((t) => <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t === 'person' ? '👤 Person' : t === 'company' ? '🏢 Company' : '⚡ Signals'}</button>)}
      </div>
      {err && <div className="notice err">{err}</div>}
      {!d && !err && <div className="muted">Loading…</div>}
      {d && tab === 'person' && (
        <div className="oq-info">
          <dl className="fields">
            {row('Name', d.person.name)}{row('Title', d.person.title)}
            {row('Email', d.person.email ? <a href={`mailto:${d.person.email}`}>{d.person.email}</a> : <span className="muted">–</span>)}
            {row('Phone', d.person.phone)}
            {row('LinkedIn', d.person.linkedin ? <a href={d.person.linkedin} target="_blank" rel="noreferrer">Open profile ↗</a> : <span className="muted">–</span>)}
            {row('Language', d.person.language)}
          </dl>
          <h4>Earlier contact</h4>
          {d.history.length ? <ul className="oq-hist">{d.history.map((h, i) => <li key={i}><b>{h.kind}</b> {h.text} <span className="muted">· {ago(h.at)}</span></li>)}</ul> : <p className="muted">No emails or LinkedIn outreach from playdesc yet.</p>}
          <p><Link href={`/t/${slug}/contacts?q=${encodeURIComponent(d.person.name)}`}>Open in Contacts →</Link></p>
        </div>
      )}
      {d && tab === 'company' && (
        <div className="oq-info">
          {d.company.quarantine && <div className="notice err">⛔ In quarantine: {d.company.quarantine}</div>}
          <dl className="fields">
            {row('Company', d.company.name)}
            {row('Website', d.company.domain ? <a href={`https://${d.company.domain}`} target="_blank" rel="noreferrer">{d.company.domain} ↗</a> : null)}
            {row('Industry', d.company.industry)}{row('Employees', d.company.employees)}{row('Country', d.company.country)}
            {row('ICP fit', d.company.fitGrade ? `${d.company.fitGrade}${d.company.fitSummary ? ` – ${d.company.fitSummary}` : ''}` : d.company.fitSummary)}
            {row('CRM', d.company.crmUrl ? <a href={d.company.crmUrl} target="_blank" rel="noreferrer">Open in CRM ↗</a> : null)}
          </dl>
          {d.company.description && <p style={{ fontSize: 13.5 }}>{d.company.description}</p>}
          {d.brief && (
            <div className={`oq-research ${d.brief.verdict}`}>
              <b>Research ({ago(d.brief.at)}):</b> {d.brief.headline}
              {d.brief.mustKnow.length > 0 && <ul>{d.brief.mustKnow.map((x, i) => <li key={i}>{x}</li>)}</ul>}
              {d.brief.watchOut.length > 0 && <><b>Watch out</b><ul>{d.brief.watchOut.map((x, i) => <li key={i}>{x}</li>)}</ul></>}
              {d.brief.openers.length > 0 && <><b>Openers</b><ul>{d.brief.openers.map((x, i) => <li key={i}>{x}</li>)}</ul></>}
            </div>
          )}
          <p><Link href={`/t/${slug}/companies/${d.company.id}`}>Open the company page →</Link></p>
        </div>
      )}
      {d && tab === 'signal' && (
        <div className="oq-info">
          {d.signals.length ? d.signals.map((s) => (
            <div key={s.id} className={`oq-sig ${s.id === it.whyId ? 'main' : ''}`}>
              <div className="oq-sig-h">
                {s.id === it.whyId && <span className="oq-tag p">Reason in the queue</span>}
                {s.aboutPerson && <span className="oq-tag">About {it.name.split(' ')[0]}</span>}
                <span className="muted">{ago(s.at)} · {s.type.replace(/_/g, ' ')} · {s.source}{s.status !== 'new' && s.status !== 'seen' ? ` · ${s.status}` : ''}</span>
              </div>
              <b>{s.title}</b>
              {s.summary && <p>{s.summary}</p>}
              {s.url && <a href={s.url} target="_blank" rel="noreferrer">Source ↗</a>}
            </div>
          )) : <p className="muted">No signals.</p>}
        </div>
      )}
    </Layer>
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
  const [ch, setCh] = useState<'email' | 'linkedin'>(prep.email ? 'email' : 'linkedin');
  const version = `${it.contactId}:${prep.preparedAt}`;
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
  // Startknappen och eventuella fel följer med meddelandet, även i den stora vyn.
  const startSeq = seq && !(sentEmail && sentLi) && (
        <div className="oq-go">
          <button className="btn-primary" disabled={busy} onClick={() => {
            if (!window.confirm(`Start the sequence to ${it.name}?\n\n1. The email goes out now (or at the next allowed time).\n2. The LinkedIn ${prep.liConnected ? 'message' : 'connection request'} is queued for ${prep.linkedinAfterDays} day(s) later${li?.refersToEmail ? ' – it mentions the email only if the email has actually been sent by then' : ''}.`)) return;
            go(['email', 'linkedin']);
          }}>{busy ? 'Starting…' : '▶ Start sequence'}</button>
          <span className="muted" style={{ fontSize: 12 }}>Follows your sending rules (days, times and limits).</span>
        </div>
  );
  const problem = msg?.error && <div className="notice err" style={{ margin: 0 }}>{msg.error}</div>;
  return (
    <div className="oq-comp">
      {r ? (
        <div className={`oq-research ${r.verdict}`}>
          <b>{r.verdict === 'go' ? '✓ Go' : r.verdict === 'caution' ? '⚠ Caution' : '⛔ Stop'}</b> {r.headline}
          <span className="muted"> · research {r.ran ? 'just now' : `from ${new Date(r.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`} · <Link href={`/t/${slug}/companies/${it.companyId}`}>full research →</Link></span>
        </div>
      ) : prep.researchError ? <div className="muted" style={{ fontSize: 12.5 }}>Research could not be fetched ({prep.researchError}) – the messages are based on the signals only.</div> : null}

      {both ? (
        <div className="mf-tabs" role="tablist" aria-label="Message">
          <button type="button" role="tab" aria-selected={ch === 'email'} className={ch === 'email' ? 'on' : ''} onClick={() => setCh('email')}>{seq ? '1 · ' : ''}✉ Email<small>{sentEmail ? '✓ handled' : seq && !prep.emailAlreadySent ? 'now (within your sending hours)' : ''}</small></button>
          <button type="button" role="tab" aria-selected={ch === 'linkedin'} className={ch === 'linkedin' ? 'on' : ''} onClick={() => setCh('linkedin')}>{seq ? '2 · ' : ''}in LinkedIn<small>{sentLi ? '✓ queued' : seq ? `${prep.linkedinAfterDays} day${prep.linkedinAfterDays === 1 ? '' : 's'} later${prep.liConnected ? '' : ' · message after they accept'}` : ''}</small></button>
        </div>
      ) : null}

      {email && ch === 'email' && (
        <MessageFocus key="email" slug={slug} contactId={it.contactId} channel="email" to={`${it.name}${prep.toEmail ? ` <${prep.toEmail}>` : ''}`} version={version} disabled={sentEmail}
          parts={[{ key: 'subject', label: 'Subject', value: email.subject, kind: 'subject' }, { key: 'body', label: 'Email', value: email.body, kind: 'text' }]}
          onChange={(k, v) => setEmail({ ...email, [k]: v })}
          actions={sentEmail ? <span className="oq-done">✓ handled</span> : <>
            {mailboxes.length > 1 && <label className="muted" style={{ fontSize: 13 }}>From <select value={mailbox} onChange={(e) => setMailbox(e.target.value)}>{mailboxes.map((m) => <option key={m.id} value={m.id}>{m.address}</option>)}</select></label>}
            {!seq && <button className="btn-primary oq-big" disabled={busy} onClick={() => go(['email'])}>{busy ? 'Sending…' : '✉ Send email'}</button>}
            {startSeq}{problem}
          </>} />
      )}
      {li && ch === 'linkedin' && (
        <>
          <MessageFocus key="linkedin" slug={slug} contactId={it.contactId} channel="linkedin" to={it.name} version={version} disabled={sentLi}
            parts={[...(prep.liConnected ? [] : [{ key: 'note', label: 'Connection note', value: li.note, kind: 'text' as const, max: 300 }]), { key: 'message', label: prep.liConnected ? 'Message' : 'Message after they accept', value: li.message, kind: 'text' as const }]}
            onChange={(k, v) => setLi({ ...li, [k]: v })}
            actions={sentLi ? <span className="oq-done">✓ queued</span> : <>
              {!seq && <button className="btn-primary oq-big" disabled={busy} onClick={() => go(['linkedin'])}>{busy ? 'Adding…' : 'in Add to LinkedIn queue'}</button>}
              {startSeq}{problem}
            </>} />
          {li.refersToEmail && (
            <details className="oq-alt oq-draft">
              <summary>Refers to the email – version used if no email has gone out by then</summary>
              {!prep.liConnected && <textarea rows={3} maxLength={300} value={li.noteNoEmail} onChange={(e) => setLi({ ...li, noteNoEmail: e.target.value })} disabled={sentLi} aria-label="Connection note without email reference" />}
              <textarea rows={5} value={li.messageNoEmail} onChange={(e) => setLi({ ...li, messageNoEmail: e.target.value })} disabled={sentLi} aria-label="Message without email reference" />
            </details>
          )}
        </>
      )}

      {msg?.ok && <div className="notice" style={{ margin: 0 }}>✓ {msg.ok}</div>}
    </div>
  );
}
