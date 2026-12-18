'use client';

import { useCallback, useState } from 'react';
import { Layer } from '@/app/components/Layer';
import type { LinkedInMessage } from '@/lib/linkup';
import { loadConversation } from './actions';

const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-GB', { timeZone: 'Europe/Stockholm', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');

/** Öppnar en LinkedIn-konversation i ett lager. Läser bara – markerar inget som läst. */
export function Thread({ slug, id, name, headline, profileUrl, children }: { slug: string; id: string; name: string; headline: string | null; profileUrl: string | null; children: React.ReactNode }) {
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
          <div className="muted" style={{ fontSize: 12, marginTop: 12 }}>Reply on LinkedIn – opening it here does not mark the conversation as read.</div>
        </Layer>
      )}
    </>
  );
}
