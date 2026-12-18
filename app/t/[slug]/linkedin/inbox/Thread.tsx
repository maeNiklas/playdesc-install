'use client';

import { useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Layer } from '@/app/components/Layer';
import type { LinkedInMessage } from '@/lib/linkup';
import { loadConversation, sendReply } from './actions';

const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-GB', { timeZone: 'Europe/Stockholm', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');

/** Öppnar en LinkedIn-konversation i ett lager. Läser bara – markerar inget som läst. */
export function Thread({ slug, id, name, headline, profileUrl, warning, children }: { slug: string; id: string; name: string; headline: string | null; profileUrl: string | null; warning?: string | null; children: React.ReactNode }) {
  const router = useRouter();
  const [reply, setReply] = useState('');
  const [sending, setSending] = useState(false);
  const [sendErr, setSendErr] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<LinkedInMessage[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const close = useCallback(() => setOpen(false), []);
  async function show() {
    setOpen(true);
    if (msgs) return;
    setErr(null);
    const r = await loadConversation(slug, id);
    if (r.error) setErr(r.error); else setMsgs(r.messages ?? []);
  }
  async function send() {
    const text = reply.trim();
    if (!text || sending) return;
    if (warning && !window.confirm(`${warning}\n\nSend the reply anyway?`)) return;
    setSending(true); setSendErr(null);
    const r = await sendReply(slug, id, text);
    setSending(false);
    if (r.error) return setSendErr(r.error);
    setMsgs((m) => [...(m ?? []), { text, at: new Date().toISOString(), sender: 'You', fromMe: true }]);
    setReply('');
    router.refresh();
  }
  return (
    <>
      <button type="button" className="ib-row-btn" onClick={show}>{children}</button>
      {open && (
        <Layer title={name} subtitle={<>{headline}{profileUrl && <> · <a href={profileUrl} target="_blank" rel="noopener noreferrer">Open on LinkedIn ↗</a></>}</>} onClose={close}>
          {err ? <div className="notice err">{err}</div>
            : !msgs ? <div className="muted">Loading the conversation from LinkedIn…</div>
            : !msgs.length ? <div className="muted">No messages in this conversation.</div>
            : (
              <div className="ib-thread">
                {msgs.map((m, i) => (
                  <div key={i} className={`ib-msg ${m.fromMe ? 'me' : ''}`}>
                    <div className="ib-bubble">{m.text}</div>
                    <div className="ib-meta">{m.fromMe ? 'You' : m.sender} · {fmt(m.at)}</div>
                  </div>
                ))}
              </div>
            )}
          {msgs && !err && (
            <div className="ib-reply">
              {warning && <div className="ib-warn">⛔ {warning}</div>}
              <textarea value={reply} onChange={(e) => setReply(e.target.value)} rows={3} placeholder={`Reply to ${name}…`} disabled={sending}
                onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); } }} />
              {sendErr && <div className="notice err">{sendErr}</div>}
              <div className="ib-reply-foot">
                <span className="muted">Sent from your LinkedIn account right away · ⌘/Ctrl + Enter to send</span>
                <button type="button" className="btn-primary" disabled={sending || !reply.trim()} onClick={send}>{sending ? 'Sending…' : 'Send reply'}</button>
              </div>
            </div>
          )}
          <div className="muted" style={{ fontSize: 12, marginTop: 10 }}>Opening the conversation here does not mark it as read on LinkedIn.</div>
        </Layer>
      )}
    </>
  );
}
