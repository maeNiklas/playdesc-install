'use client';

import Link from 'next/link';
import { useCallback, useState } from 'react';
import { Layer } from '../../../components/Layer';

export type SentRow = { id: string; to: string; from: string | null; name: string | null; subject: string; sent: string; replied: string | null; reply: string | null; companyId: string | null; company: string | null };

/** Ämnesraden i listan. Klick öppnar hela mejlet, hämtat ur användarens egen Skickat-mapp. */
export function OpenEmail({ slug, row }: { slug: string; row: SentRow }) {
  const [open, setOpen] = useState(false);
  const [mail, setMail] = useState<{ text?: string; url?: string | null; error?: string } | null>(null);
  const close = useCallback(() => setOpen(false), []);
  const show = async () => {
    setOpen(true);
    if (mail && !mail.error) return;
    setMail(null);
    try {
      const r = await fetch('/api/sent-email', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ slug, id: row.id }) });
      setMail(await r.json());
    } catch { setMail({ error: 'Could not load the email. Try again.' }); }
  };
  return (
    <>
      <button type="button" className="mf-linkbtn sent-open" onClick={show}>{row.subject || '(no subject)'}</button>
      {open && (
        <Layer wide title="Sent email" subtitle={`${row.sent}${row.from ? ` · from ${row.from}` : ''}`} onClose={close}>
          <div className="mf">
            {row.replied && <div className="notice"><b>Replied {row.replied}</b>{row.reply && <div style={{ marginTop: 4 }}>{row.reply}</div>}</div>}
            <div className="mf-paper">
              <div className="mf-to"><span className="mf-ch">✉</span><span className="muted">To</span><b>{row.name ? `${row.name} <${row.to}>` : row.to}</b></div>
              <div className="mf-part subject"><div className="mf-lbl">Subject</div><div className="mf-text">{row.subject || '(no subject)'}</div></div>
              <div className="mf-part">
                <div className="mf-lbl">Email</div>
                {!mail ? <div className="mf-wait" aria-label="Loading the email"><i /><i /></div>
                  : mail.error ? <div className="mf-warn">{mail.error}</div>
                  : <div className="mf-text">{mail.text || 'The email has no text.'}</div>}
              </div>
              <div className="mf-actions">
                {mail?.url && <a className="btn" href={mail.url} target="_blank" rel="noreferrer">Open in your mailbox ↗</a>}
                {row.companyId && <Link className="btn" href={`/t/${slug}/companies/${row.companyId}`}>Open {row.company ?? 'company'}</Link>}
              </div>
            </div>
            <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>The text is read from your own mailbox when you open it. Your colleagues cannot open it here.</p>
          </div>
        </Layer>
      )}
    </>
  );
}
