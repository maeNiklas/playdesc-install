import Link from 'next/link';
import { getTenantContext } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { LinkedInSidebar } from '../../../../components/LinkedInSidebar';
import { cancelOutreachForm, checkOutreachForm } from '../actions';
import { fmtDate, LI_CSS, LI_STATUS, outreachCounts, StatusChip } from '../shared';

export const dynamic = 'force-dynamic';

const FILTERS: { key: string; label: string; statuses: string[] }[] = [
  { key: 'all', label: 'All', statuses: [] },
  { key: 'invite_pending', label: 'Waiting for reply', statuses: ['invite_pending'] },
  { key: 'message_scheduled', label: 'Message scheduled', statuses: ['message_scheduled', 'sending'] },
  { key: 'message_sent', label: 'Message sent', statuses: ['message_sent'] },
  { key: 'connected', label: 'Connected', statuses: ['connected'] },
  { key: 'closed', label: 'Expired / cancelled / failed', statuses: ['expired', 'cancelled', 'failed'] },
];

export default async function LinkedInOutreach({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ status?: string }> }) {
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
  const [{ data: rows }, counts] = await Promise.all([q, outreachCounts(t)]);
  const n = (f: (typeof FILTERS)[number]) => (f.statuses.length ? f.statuses : Object.keys(LI_STATUS)).reduce((a, s) => a + (counts[s] ?? 0), 0);

  return (
    <div className="app">
      <LinkedInSidebar email={ctx.email} tenant={ctx.tenant} memberships={ctx.memberships} isPlatformAdmin={ctx.isPlatformAdmin} canManage={ctx.canManage} active="outreach" />
      <div className="main">
        <div className="topbar"><div className="crumb li-top"><span className="li-logo">in</span>LinkedIn · Outreach</div></div>
        <div className="page"><div className="page-inner wide">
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
                      <td className="muted" style={{ whiteSpace: 'nowrap' }}>{fmtDate(o.invited_at)}</td>
                      <td className="muted" style={{ whiteSpace: 'nowrap' }}>{fmtDate(o.connected_at)}</td>
                      <td style={{ minWidth: 220, fontSize: 13 }}>
                        {o.message_sent_at ? <span className="muted">Sent {fmtDate(o.message_sent_at)}</span>
                          : o.message_send_at ? <span className="muted">Goes out {fmtDate(o.message_send_at)}</span>
                          : o.message ? <span className="muted">{o.delay_days} day{o.delay_days === 1 ? '' : 's'} after accept</span> : <span className="muted">No message</span>}
                        {o.message && <details><summary style={{ cursor: 'pointer', fontSize: 12 }}>Show text</summary><div style={{ whiteSpace: 'pre-wrap', fontSize: 12 }}>{o.message}</div></details>}
                      </td>
                      <td className="muted" style={{ fontSize: 12 }}>{o.user_email}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {o.status === 'invite_pending' && <form action={checkOutreachForm.bind(null, slug, o.id)} style={{ display: 'inline' }}><button className="btn" style={{ fontSize: 12 }}>Check now</button></form>}
                        {(o.status === 'invite_pending' || o.status === 'message_scheduled') && <form action={cancelOutreachForm.bind(null, slug, o.id)} style={{ display: 'inline', marginLeft: 4 }}><button className="btn" style={{ fontSize: 12 }}>Cancel</button></form>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <style>{LI_CSS}</style>
        </div></div>
      </div>
    </div>
  );
}
