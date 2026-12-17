import Link from 'next/link';
import { getTenantContext } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { LinkedInSidebar } from '../../../../components/LinkedInSidebar';
import { cancelOutreachForm, checkOutreachForm, clearQueue, saveQueueSettings, setQueuePaused } from '../actions';
import { getLinkedInSettings, hhmm, inWindow, nextWindowOpen, sentToday, startOfToday } from '@/lib/linkedin-queue';
import { fmtDate, LI_CSS, LI_STATUS, outreachCounts, StatusChip } from '../shared';

export const dynamic = 'force-dynamic';

const FILTERS: { key: string; label: string; statuses: string[] }[] = [
  { key: 'all', label: 'All', statuses: [] },
  { key: 'queued', label: 'In queue', statuses: ['queued'] },
  { key: 'invite_pending', label: 'Waiting for reply', statuses: ['invite_pending'] },
  { key: 'message_scheduled', label: 'Message scheduled', statuses: ['message_scheduled', 'sending'] },
  { key: 'message_sent', label: 'Message sent', statuses: ['message_sent'] },
  { key: 'connected', label: 'Connected', statuses: ['connected'] },
  { key: 'closed', label: 'Expired / cancelled / failed', statuses: ['expired', 'cancelled', 'failed'] },
];

export default async function LinkedInOutreach({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ status?: string; ok?: string; err?: string }> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getTenantContext(slug);
  const t = ctx.tenant.id;
  const base = `/t/${slug}`;
  const filter = FILTERS.find((f) => f.key === sp.status) ?? FILTERS[0];
  let q = createAdminClient().from('linkedin_outreach')
    .select('id, status, user_email, invite_note, message, delay_days, created_at, invited_at, connected_at, message_send_at, message_sent_at, error, profile_url, contacts(full_name, title), companies(id, name)')
    .eq('tenant_id', t).order('created_at', { ascending: false }).limit(300);
  if (filter.statuses.length) q = q.in('status', filter.statuses);
  if (filter.key === 'queued') q = q.order('queued_at', { ascending: true });
  const [{ data: rows }, counts, qs, today] = await Promise.all([q, outreachCounts(t), getLinkedInSettings(t), sentToday(t)]);
  const queued = counts.queued ?? 0;
  const now = new Date();
  const open = inWindow(qs, now);
  const next = qs.next_send_at && new Date(qs.next_send_at) > now ? new Date(qs.next_send_at) : null;
  const when = (d: Date) => d.toLocaleString('en-GB', { timeZone: 'Europe/Stockholm', weekday: 'short', hour: '2-digit', minute: '2-digit' });
  const state = !queued ? { tone: 'off', text: 'The queue is empty.' }
    : qs.paused ? { tone: 'warn', text: 'Paused – nothing is sent until you resume.' }
    : today >= qs.daily_limit ? { tone: 'wait', text: `Today’s limit of ${qs.daily_limit} is reached – continues ${when(nextWindowOpen(qs, new Date(startOfToday(now).getTime() + 25 * 3600_000)))}.` }
    : !open ? { tone: 'wait', text: `Outside sending hours – starts ${when(nextWindowOpen(qs, now))}.` }
    : { tone: 'ok', text: next ? `Sending – next message around ${when(next)} (random pause).` : 'Sending – the next message goes out within a few minutes.' };
  const daysLeft = queued ? Math.ceil(Math.max(0, queued - Math.max(0, qs.daily_limit - today)) / qs.daily_limit) : 0;
  const n = (f: (typeof FILTERS)[number]) => (f.statuses.length ? f.statuses : Object.keys(LI_STATUS)).reduce((a, s) => a + (counts[s] ?? 0), 0);

  return (
    <div className="app">
      <LinkedInSidebar email={ctx.email} tenant={ctx.tenant} memberships={ctx.memberships} isPlatformAdmin={ctx.isPlatformAdmin} canManage={ctx.canManage} active="outreach" />
      <div className="main">
        <div className="topbar"><div className="crumb li-top"><span className="li-logo">in</span>LinkedIn · Outreach</div></div>
        <div className="page"><div className="page-inner wide">
          {sp.ok && <div className="notice">{sp.ok}</div>}
          {sp.err && <div className="notice err">{sp.err}</div>}
          <div className="card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
              <h2 style={{ margin: 0 }}>Sending queue</h2>
              <Link href={`${base}/linkedin/templates`} style={{ fontSize: 13 }}>Message templates →</Link>
            </div>
            <div className={`q-state ${state.tone}`}><b>{state.text}</b></div>
            <div className="li-kpis">
              <Link href={`${base}/linkedin/outreach?status=queued`} className="li-kpi"><b>{queued.toLocaleString('en-GB')}</b><span>In queue{daysLeft ? ` · ≈ ${daysLeft} more day${daysLeft === 1 ? '' : 's'}` : ''}</span></Link>
              <div className="li-kpi"><b>{today} / {qs.daily_limit}</b><span>Sent today (requests + messages)</span></div>
              <div className="li-kpi"><b>{hhmm(qs.window_start)}–{hhmm(qs.window_end)}</b><span>{qs.weekdays_only ? 'Weekdays' : 'Every day'}, Swedish time</span></div>
              <div className="li-kpi"><b>{qs.min_gap}–{qs.max_gap} min</b><span>Random pause between messages</span></div>
            </div>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>
              One message at a time. Activate a template for people under <Link href={`${base}/linkedin/contacts`}>Contacts in playdesc</Link>. If someone is not a connection yet, a connection request is sent (counts towards the daily limit) and the message follows the day after they accept.
            </p>
            <div className="acts" style={{ flexWrap: 'wrap' }}>
              <form action={setQueuePaused.bind(null, slug, !qs.paused)}><button className={qs.paused ? 'btn-primary' : 'btn'}>{qs.paused ? '▶ Resume queue' : '❚❚ Pause queue'}</button></form>
              {queued > 0 && <form action={clearQueue.bind(null, slug)}><button className="btn">Remove all {queued} from queue</button></form>}
            </div>
            {ctx.canManage && (
              <details>
                <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>Sending rules</summary>
                <form action={saveQueueSettings.bind(null, slug)} className="q-form">
                  <label>Max per day<input type="number" name="daily_limit" min={1} max={80} defaultValue={qs.daily_limit} /></label>
                  <label>From<input type="time" name="window_start" defaultValue={hhmm(qs.window_start)} /></label>
                  <label>To<input type="time" name="window_end" defaultValue={hhmm(qs.window_end)} /></label>
                  <label>Pause min (minutes)<input type="number" name="min_gap" min={1} max={240} defaultValue={qs.min_gap} /></label>
                  <label>Pause max (minutes)<input type="number" name="max_gap" min={1} max={480} defaultValue={qs.max_gap} /></label>
                  <label className="q-check"><input type="checkbox" name="weekdays_only" defaultChecked={qs.weekdays_only} /> Weekdays only</label>
                  <div><button className="btn-primary">Save rules</button></div>
                </form>
                <p className="muted" style={{ margin: '6px 0 0', fontSize: 12 }}>LinkedIn restricts accounts that send too much: keep it at around 30 a day, and the pause long enough that the day’s messages spread over your sending hours.</p>
              </details>
            )}
          </div>

          <div className="card">
            <h2>Connection requests and messages</h2>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>
              Requests are checked for acceptance every few hours. When accepted, the follow-up message goes out after the delay you chose. Requests not accepted within 30 days expire.
            </p>
            <div className="li-filters">
              {FILTERS.map((f) => <Link key={f.key} href={f.key === 'all' ? `${base}/linkedin/outreach` : `${base}/linkedin/outreach?status=${f.key}`} aria-current={f === filter ? 'page' : undefined}>{f.label} ({n(f)})</Link>)}
            </div>
            {!rows?.length ? <p className="muted" style={{ margin: 0 }}>Nothing here.</p> : (
              <table className="plain">
                <thead><tr><th>Person</th><th>Company</th><th>Status</th><th>Request sent</th><th>Accepted</th><th>Message</th><th>By</th><th></th></tr></thead>
                <tbody>
                  {rows.map((o: any) => (
                    <tr key={o.id}>
                      <td><b><a href={o.profile_url} target="_blank" rel="noreferrer">{o.contacts?.full_name ?? 'LinkedIn profile'}</a></b>{o.contacts?.title && <div className="muted" style={{ fontSize: 12 }}>{o.contacts.title}</div>}</td>
                      <td>{o.companies ? <Link href={`${base}/companies/${o.companies.id}`}>{o.companies.name}</Link> : '–'}</td>
                      <td><StatusChip status={o.status} />{o.error && <div className="err-text" style={{ fontSize: 12, maxWidth: 260 }}>{String(o.error).slice(0, 160)}</div>}</td>
                      <td className="muted" style={{ whiteSpace: 'nowrap' }}>{o.status === 'queued' ? 'Waiting in queue' : fmtDate(o.invited_at)}</td>
                      <td className="muted" style={{ whiteSpace: 'nowrap' }}>{fmtDate(o.connected_at)}</td>
                      <td style={{ minWidth: 220, fontSize: 13 }}>
                        {o.message_sent_at ? <span className="muted">Sent {fmtDate(o.message_sent_at)}</span>
                          : o.message_send_at ? <span className="muted">Goes out {fmtDate(o.message_send_at)}</span>
                          : o.status === 'queued' ? <span className="muted">Sent from the queue</span>
                          : o.message ? <span className="muted">{o.delay_days} day{o.delay_days === 1 ? '' : 's'} after accept</span> : <span className="muted">No message</span>}
                        {o.message && <details><summary style={{ cursor: 'pointer', fontSize: 12 }}>Show text</summary><div style={{ whiteSpace: 'pre-wrap', fontSize: 12 }}>{o.message}</div></details>}
                      </td>
                      <td className="muted" style={{ fontSize: 12 }}>{o.user_email}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {o.status === 'invite_pending' && <form action={checkOutreachForm.bind(null, slug, o.id)} style={{ display: 'inline' }}><button className="btn" style={{ fontSize: 12 }}>Check now</button></form>}
                        {(o.status === 'queued' || o.status === 'invite_pending' || o.status === 'message_scheduled') && <form action={cancelOutreachForm.bind(null, slug, o.id)} style={{ display: 'inline', marginLeft: 4 }}><button className="btn" style={{ fontSize: 12 }}>Cancel</button></form>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <style>{LI_CSS + `
.q-state { padding: 8px 12px; border-radius: 8px; font-size: 14px; background: var(--hover); }
.q-state.ok { background: #dcfce7; color: #166534; }
.q-state.wait { background: #e8f1fb; color: #0a66c2; }
.q-state.warn { background: #fef3c7; color: #92400e; }
.q-form { display: flex; flex-wrap: wrap; gap: 10px; align-items: flex-end; margin-top: 8px; }
.q-form label { display: grid; gap: 3px; font-size: 12px; font-weight: 600; }
.q-form input[type=number] { width: 90px; }
.q-check { display: flex !important; align-items: center; gap: 6px; padding-bottom: 6px; }
`}</style>
        </div></div>
      </div>
    </div>
  );
}
