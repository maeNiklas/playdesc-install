import { getSendingSettings } from '@/lib/sending-settings';
import { nextSendTime } from '@/lib/work-hours';
import { getTenantContext } from '@/lib/auth';
import { configuredProviders, listMailboxes, MAIL_PROVIDERS, type MailProvider } from '@/lib/mailbox';
import { createAdminClient } from '@/lib/supabase/admin';
import { Sidebar } from '../../../components/Sidebar';
import { cancelScheduled, disconnectMyMailbox, makeDefaultMailbox } from './actions';

export const dynamic = 'force-dynamic';

const COLORS: Record<MailProvider, string> = { google: '#ea4335', microsoft: '#0078d4' };

export default async function MailboxPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ mailbox?: string; mailbox_msg?: string }> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getTenantContext(slug);
  const [boxes, { data: sends }, { data: queued }, sending] = await Promise.all([
    listMailboxes(ctx.email),
    createAdminClient().from('email_sends').select('id, to_email, from_address, subject, sent_at, company_id').eq('tenant_id', ctx.tenant.id).eq('user_email', ctx.email).order('sent_at', { ascending: false }).limit(20),
    createAdminClient().from('scheduled_emails').select('id, to_email, subject, send_at, status, error, step, company_id')
      .eq('tenant_id', ctx.tenant.id).eq('user_email', ctx.email).in('status', ['scheduled', 'failed']).order('send_at').limit(50),
    getSendingSettings(ctx.tenant.id),
  ]);
  const available = configuredProviders();
  return (
    <div className="app">
      <Sidebar email={ctx.email} isPlatformAdmin={ctx.isPlatformAdmin} memberships={ctx.memberships} tenant={ctx.tenant} canManage={ctx.canManage} active="mailbox" />
      <div className="main">
        <div className="topbar"><div className="crumb"><span className="av" style={{ background: '#475569' }}>@</span>My mailbox</div></div>
        <div className="page"><div className="page-inner">
          {sp.mailbox === 'connected' && <div className="notice">Connected {sp.mailbox_msg} to your user {ctx.email}. Only you can send from it, directly from Opportunity Desk.</div>}
          {sp.mailbox === 'error' && <div className="notice err">Could not connect: {sp.mailbox_msg ?? 'unknown error'}</div>}
          {sp.mailbox === 'not_configured' && <div className="notice err">That provider is not set up on the server yet.</div>}
          <div className="card">
            <h2>Send from your own mailbox</h2>
            <div className="notice" style={{ margin: 0 }}>Mailboxes on this page belong to <b>{ctx.email}</b>. Every user connects their own – colleagues cannot see or send from yours.</div>
            <p className="muted" style={{ margin: 0 }}>
              Connect as many mailboxes as you like – Google (Gmail / Workspace) and Microsoft (Outlook / 365), on any domain – so you can send drafted emails directly from playdesc. Emails are sent from the address you choose and appear in that mailbox's Sent folder. playdesc also looks for earlier emails with a company when you click “Check everything before contact”; it never changes or deletes anything in your mailbox.
              The connection is personal and works for all workspaces you have access to. Read more in our <a href="/privacy#mailbox">Privacy Policy</a>.
            </p>
            {boxes.length > 0 && (
              <table className="plain">
                <thead><tr><th>Mailbox</th><th>Connected to user</th><th>Provider</th><th>Status</th><th></th></tr></thead>
                <tbody>
                  {boxes.map((m) => (
                    <tr key={m.id}>
                      <td><b>{m.mailbox_address}</b>{m.is_default && <span className="chip c-src" style={{ marginLeft: 6 }}>Default</span>}</td>
                      <td className="muted">{ctx.email}</td>
                      <td className="muted">{MAIL_PROVIDERS[m.provider].label}</td>
                      <td>{m.last_error ? <span className="err-text">Needs reconnecting</span> : <span className="muted">Connected {new Date(m.connected_at).toLocaleDateString('en-GB', { timeZone: 'Europe/Stockholm' })}</span>}</td>
                      <td>
                        <div className="acts">
                          {!m.is_default && <form action={makeDefaultMailbox.bind(null, slug)}><input type="hidden" name="id" value={m.id} /><button className="btn">Make default</button></form>}
                          {m.last_error && <a className="btn" href={`/api/mailbox/${m.provider}/connect?return=/t/${slug}/mailbox`}>Reconnect</a>}
                          <form action={disconnectMyMailbox.bind(null, slug)}><input type="hidden" name="id" value={m.id} /><button className="btn danger-btn">Disconnect</button></form>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <div className="acts">
              {(Object.keys(MAIL_PROVIDERS) as MailProvider[]).map((p) => available.includes(p) ? (
                <a key={p} className="btn" href={`/api/mailbox/${p}/connect?return=/t/${slug}/mailbox`}>
                  <span style={{ color: COLORS[p], fontWeight: 700, marginRight: 6 }}>●</span>{boxes.some((b) => b.provider === p) ? 'Add another' : 'Connect'} {p === 'google' ? 'Google account' : 'Microsoft account'}
                </a>
              ) : (
                <span key={p} className="btn" style={{ opacity: 0.5, cursor: 'not-allowed' }} title="Not set up on the server yet">
                  <span style={{ color: COLORS[p], fontWeight: 700, marginRight: 6 }}>●</span>Connect {p === 'google' ? 'Google account' : 'Microsoft account'}
                </span>
              ))}
            </div>
            {available.length < 2 && (
              <div className="notice err">
                {available.length ? 'One provider is' : 'Google and Microsoft are'} not set up on the server yet. A platform administrator needs to add {!available.includes('google') && 'GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET'}{available.length === 0 && ' and '}{!available.includes('microsoft') && 'MICROSOFT_OAUTH_CLIENT_ID / MICROSOFT_OAUTH_CLIENT_SECRET'} in Vercel.
              </div>
            )}
            {boxes.length > 1 && <p className="muted" style={{ margin: 0, fontSize: 12 }}>The default mailbox is pre-selected when you send; you can pick another one for each email.</p>}
          </div>
          {(queued?.length ?? 0) > 0 && (
            <div className="card">
              <h2>Scheduled emails ({queued!.length})</h2>
              <p className="muted" style={{ margin: 0 }}>Emails are only sent on weekdays 08:30–17:00 Swedish time – anything you send outside those hours is queued until 08:30 the next working day. Follow-ups go out at 08:30 on their day. Cancel them if the person replies.</p>
              <table className="plain">
                <thead><tr><th>When</th><th>To</th><th>Subject</th><th></th></tr></thead>
                <tbody>
                  {queued!.map((q) => (
                    <tr key={q.id}>
                      <td style={{ whiteSpace: 'nowrap' }}>{q.status === 'failed' ? <span className="err-text" title={q.error ?? undefined}>Failed</span> : nextSendTime(new Date(q.send_at), sending.email).toLocaleString('en-GB', { timeZone: 'Europe/Stockholm', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</td>
                      <td>{q.company_id ? <a href={`/t/${slug}/companies/${q.company_id}`}>{q.to_email}</a> : q.to_email}</td>
                      <td>{q.step ? `Email ${q.step}: ` : ''}{q.subject}{q.status === 'failed' && q.error && <div className="err-text" style={{ fontSize: 12 }}>{q.error}</div>}</td>
                      <td>{q.status === 'scheduled' && <form action={cancelScheduled.bind(null, slug, q.id)}><button className="btn">Cancel</button></form>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {(sends?.length ?? 0) > 0 && (
            <div className="card">
              <h2>Recently sent from playdesc</h2>
              <p className="muted" style={{ margin: 0 }}>Your 20 latest. <a href={`/t/${slug}/emails`}>See all sent emails, with text and replies →</a></p>
              <table className="plain">
                <thead><tr><th>Sent</th><th>From</th><th>To</th><th>Subject</th></tr></thead>
                <tbody>
                  {sends!.map((s) => (
                    <tr key={s.id}>
                      <td className="muted" style={{ whiteSpace: 'nowrap' }}>{new Date(s.sent_at).toLocaleString('en-GB', { timeZone: 'Europe/Stockholm' })}</td>
                      <td className="muted">{s.from_address ?? '–'}</td>
                      <td>{s.company_id ? <a href={`/t/${slug}/companies/${s.company_id}`}>{s.to_email}</a> : s.to_email}</td>
                      <td>{s.subject}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div></div>
      </div>
    </div>
  );
}
