'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { MessageFocus } from './MessageFocus';
import { ResearchNote, shareResearch, type ResearchInfo } from './ResearchNote';
import { cancelLinkedInOutreach, checkLinkedInOutreach, draftLinkedInTexts, linkedinOutreachState, startLinkedInOutreach } from '../t/[slug]/linkedin-actions';

type Row = { id: string; status: string; invite_note: string | null; message: string | null; delay_days: number; invited_at: string | null; connected_at: string | null; message_send_at: string | null; message_sent_at: string | null; error: string | null; created_at: string };
const when = (d: string | null) => (d ? new Date(d).toLocaleString('en-GB', { timeZone: 'Europe/Stockholm', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const STATUS: Record<string, string> = {
  queued: 'Waiting in the LinkedIn queue', invite_pending: 'Connection request sent – waiting for them to accept', message_scheduled: 'Message scheduled', sending: 'Sending message…',
  message_sent: 'Message sent', connected: 'Connected', expired: 'Request not accepted within 30 days', cancelled: 'Cancelled', failed: 'Failed',
};

/** Kontaktförfrågan och meddelande på LinkedIn för en person (via LinkupAPI). */
export function LinkedInOutreach({ slug, contactId, name, aiEnabled }: { slug: string; contactId: string; name: string; aiEnabled: boolean }) {
  const [research, setResearch] = useState<ResearchInfo | null>(null);
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [connected, setConnected] = useState<boolean | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [note, setNote] = useState('');
  const [message, setMessage] = useState('');
  const [aiVersion, setAiVersion] = useState(0); // > 0 = texten är skriven av AI:n och visas i fokus med källor
  const [delay, setDelay] = useState('1');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState<{ ok?: string; error?: string } | null>(null);

  async function load() {
    setLoading(true);
    const r = await linkedinOutreachState(slug, contactId);
    setLoading(false);
    if ('error' in r && r.error) return setMsg({ error: r.error });
    setConnected((r as any).connected); setRows((r as any).outreach ?? []);
    if ((r as any).checkError) setMsg({ error: `Could not check the connection: ${(r as any).checkError}` });
  }
  useEffect(() => { load(); }, [contactId]); // eslint-disable-line react-hooks/exhaustive-deps

  const active = rows.find((r) => ['invite_pending', 'message_scheduled', 'sending'].includes(r.status));
  const first = name.split(' ')[0];

  async function draft() {
    setBusy('draft'); setMsg(null);
    const r = await draftLinkedInTexts(slug, contactId);
    setBusy('');
    if ('error' in r && r.error) return setMsg({ error: r.error });
    setResearch((r as any).research ?? null); shareResearch((r as any).research);
    if (connected !== true) setNote((r as any).note ?? '');
    setMessage((r as any).message ?? '');
    setAiVersion((v) => v + 1);
  }
  async function start() {
    const when = Number(delay) === 0 ? 'right after they accept' : `${delay} day${Number(delay) > 1 ? 's' : ''} after they accept`;
    const text = connected
      ? `${Number(delay) === 0 ? 'Send the message' : `Schedule the message in ${delay} day(s)`} to ${name} on LinkedIn?`
      : message.trim()
        ? `Start the LinkedIn sequence for ${name}?\n\n1. The connection request${note.trim() ? ' with your note' : ''} is sent now.\n2. Your message is sent automatically ${when}.\n\nIf they have not accepted within 30 days, nothing more is sent. You can cancel the message at any time under LinkedIn → Outreach.`
        : `Send the connection request to ${name} on LinkedIn?\n\nNo message is scheduled – write one under “Message after they accept” if you want it sent automatically when they accept.`;
    if (!window.confirm(text)) return;
    setBusy('start'); setMsg(null);
    const r = await startLinkedInOutreach(slug, contactId, { note: connected ? '' : note, message, delayDays: Number(delay) });
    setBusy('');
    setMsg(r as any);
    if ('ok' in r) { setNote(''); setMessage(''); setAiVersion(0); await load(); router.refresh(); }
  }
  async function cancel(id: string) {
    if (!window.confirm('Cancel this LinkedIn outreach? A request that was already sent stays on LinkedIn.')) return;
    const r = await cancelLinkedInOutreach(slug, id);
    if ('error' in r && r.error) return setMsg({ error: r.error });
    await load();
  }
  async function check(id: string) {
    setBusy('check'); setMsg(null);
    const r = await checkLinkedInOutreach(slug, id);
    setBusy(''); setMsg(r as any); await load();
  }

  return (
    <div className="li-out" onClick={(e) => e.stopPropagation()}>
      <div className="li-out-h">
        <b>LinkedIn outreach to {first}</b>
        <span className={`chip ${connected ? 'li-con' : ''}`}>{loading ? 'Checking…' : connected === true ? '1st-degree connection' : connected === false ? 'Not connected' : 'Connection unknown'}</span>
      </div>

      {rows.length > 0 && (
        <ul className="li-rows">
          {rows.slice(0, 3).map((r) => (
            <li key={r.id}>
              <div>
                <span className="li-st">{STATUS[r.status] ?? r.status}</span>
                <span className="muted"> · {r.status === 'message_scheduled' ? `sends ${when(r.message_send_at)}`
                  : r.status === 'message_sent' ? when(r.message_sent_at)
                  : r.status === 'invite_pending' ? `sent ${when(r.invited_at)}${r.message ? ` · message goes out ${r.delay_days === 0 ? 'right after acceptance' : `${r.delay_days} day${r.delay_days > 1 ? 's' : ''} after acceptance`}` : ''}`
                  : when(r.created_at)}</span>
                {r.error && <div className="email-err">{r.error}</div>}
              </div>
              <div className="acts">
                {r.status === 'invite_pending' && <button className="btn" disabled={busy === 'check'} onClick={() => check(r.id)}>{busy === 'check' ? 'Checking…' : 'Check now'}</button>}
                {['queued', 'invite_pending', 'message_scheduled'].includes(r.status) && <button className="btn ghost" onClick={() => cancel(r.id)}>Cancel</button>}
              </div>
            </li>
          ))}
        </ul>
      )}

      {!loading && !active && (
        <div className="li-form">
          {aiVersion > 0 && (
            <MessageFocus slug={slug} contactId={contactId} channel="linkedin" to={name} version={`${contactId}:${aiVersion}`} startLarge
              parts={[...(connected !== true ? [{ key: 'note', label: 'Connection note', value: note, kind: 'text' as const, max: 300 }] : []), { key: 'message', label: connected === true ? 'Message' : 'Message after they accept', value: message, kind: 'text' as const }]}
              onChange={(k, v) => (k === 'note' ? setNote(v) : setMessage(v))} />
          )}
          {aiVersion === 0 && connected !== true && (
            <label>Connection note <span className="muted">(optional, {note.length}/300)</span>
              <textarea rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder={`Hi ${first}, …`} />
            </label>
          )}
          {aiVersion === 0 && <label>{connected === true ? 'Message' : 'Message after they accept'} <span className="muted">{connected === true ? '' : '(optional)'}</span>
            <textarea rows={4} value={message} onChange={(e) => setMessage(e.target.value)} placeholder={`Hi ${first}, thanks for connecting …`} />
          </label>}
          <div className="li-row">
            <label className="li-delay">{connected === true ? 'Send' : 'Send message'}
              <select value={delay} onChange={(e) => setDelay(e.target.value)}>
                <option value="0">{connected === true ? 'now' : 'right after acceptance'}</option>
                {[1, 2, 3, 5, 7, 14].map((d) => <option key={d} value={d}>{d} day{d > 1 ? 's' : ''} {connected === true ? 'from now' : 'after acceptance'}</option>)}
              </select>
            </label>
            <div className="acts">
              {aiEnabled && <button type="button" className="btn" disabled={!!busy} onClick={draft}>{busy === 'draft' ? 'Researching & writing…' : '✦ Write with AI'}</button>}
              <button type="button" className="btn-primary" disabled={!!busy || (connected === true && !message.trim())} onClick={start}>
                {busy === 'start' ? 'Sending…' : connected === true ? (delay === '0' ? 'Send message' : 'Schedule message') : message.trim() ? 'Send request + schedule message' : 'Send connection request'}
              </button>
            </div>
          </div>
          {connected !== true && (
            <ol className="li-seq" aria-label="What happens when you click">
              <li className="on"><b>Now</b>Connection request{note.trim() ? ' with your note' : ''}</li>
              <li className={message.trim() ? 'on' : 'off'}><b>{message.trim() ? (delay === '0' ? 'Right after they accept' : `${delay} day${Number(delay) > 1 ? 's' : ''} after they accept`) : 'No message'}</b>{message.trim() ? 'Your message is sent automatically' : 'Write a message above to send it automatically when they accept'}</li>
            </ol>
          )}
          {busy === 'draft' && <div className="muted" style={{ fontSize: 12 }}>Checking CRM, your mailbox, LinkedIn, the web and playdesc first (skipped if the research is less than 48 hours old) – this can take up to a minute.</div>}
          {research && message && <ResearchNote r={research} />}
          <div className="muted" style={{ fontSize: 11 }}>
            Acceptance is checked automatically every few hours, every day (or click “Check now”). LinkedIn messages are not limited to working hours – they go out any time, also evenings and weekends.
          </div>
        </div>
      )}
      {msg?.ok && <div className="saved-rule">✓ {msg.ok}</div>}
      {msg?.error && <div className="email-err">{msg.error}</div>}
    </div>
  );
}
