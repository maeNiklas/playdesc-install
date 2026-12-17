import Link from 'next/link';
import { getTenantContext } from '@/lib/auth';
import { getIntegrationWithSecret, listIntegrations } from '@/lib/integrations';
import { linkedInConnectionCount, linkupClient } from '@/lib/linkup';
import { createAdminClient } from '@/lib/supabase/admin';
import { LinkedInSidebar } from '../../../components/LinkedInSidebar';
import { fmtDate, LI_CSS, outreachCounts, StatusChip } from './shared';

export const dynamic = 'force-dynamic';

export default async function LinkedInOverview({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getTenantContext(slug);
  const t = ctx.tenant.id;
  const base = `/t/${slug}`;
  const li = `${base}/linkedin`;
  const db = createAdminClient();
  const count = (q: any) => q.then((r: { count: number | null }) => r.count ?? 0);
  const [integrations, counts, withLi, withoutLi, { data: recent }] = await Promise.all([
    listIntegrations(t), outreachCounts(t),
    count(db.from('contacts').select('id', { count: 'exact', head: true }).eq('tenant_id', t).not('linkedin_url', 'is', null)),
    count(db.from('contacts').select('id', { count: 'exact', head: true }).eq('tenant_id', t).is('linkedin_url', null)),
    db.from('linkedin_outreach').select('id, status, created_at, invited_at, connected_at, message_sent_at, message_send_at, error, contacts(full_name, title), companies(id, name)')
      .eq('tenant_id', t).order('created_at', { ascending: false }).limit(8),
  ]);
  const row = integrations.find((i) => i.provider === 'linkupapi');
  const profile = row?.config?.profile as { name: string; headline: string | null; url: string | null; picture: string | null } | undefined;
  const [connections, credits] = await Promise.all([row ? linkedInConnectionCount(t) : Promise.resolve(null), row ? (async () => {
    try {
      const intg = await getIntegrationWithSecret(t, { provider: 'linkupapi' });
      if (!intg) return null;
      return await Promise.race([linkupClient(intg.secret).credits(), new Promise<null>((r) => setTimeout(() => r(null), 4000))]);
    } catch { return null; }
  })() : Promise.resolve(null)]);

  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const sentRequests = counts.invite_pending + counts.connected + counts.message_scheduled + counts.sending + counts.message_sent + counts.expired;
  const accepted = counts.connected + counts.message_scheduled + counts.sending + counts.message_sent;
  const acceptRate = sentRequests ? Math.round((accepted / sentRequests) * 100) : null;
  const kpis = [
    { label: 'Requests waiting for reply', value: counts.invite_pending, href: `${li}/outreach?status=invite_pending` },
    { label: 'Messages scheduled', value: counts.message_scheduled + counts.sending, href: `${li}/outreach?status=message_scheduled` },
    { label: 'Messages sent', value: counts.message_sent, href: `${li}/outreach?status=message_sent` },
    { label: 'Acceptance rate', value: acceptRate == null ? '–' : `${acceptRate}%`, href: `${li}/outreach` },
    { label: 'Your LinkedIn connections', value: connections ? connections.count : '–', href: profile?.url ?? `${li}/contacts` },
    { label: 'Contacts in playdesc with a LinkedIn profile', value: withLi, href: `${li}/contacts` },
  ];

  return (
    <div className="app">
      <LinkedInSidebar email={ctx.email} tenant={ctx.tenant} memberships={ctx.memberships} isPlatformAdmin={ctx.isPlatformAdmin} canManage={ctx.canManage} active="overview" />
      <div className="main">
        <div className="topbar"><div className="crumb li-top"><span className="li-logo">in</span>LinkedIn · Overview</div></div>
        <div className="page"><div className="page-inner">
          <div className="card">
            <h2>Your LinkedIn connection</h2>
            {row ? (
              <div className="li-profile">
                {profile?.picture ? <img src={profile.picture} alt="" /> : <span className="li-avatar">{(profile?.name ?? 'in').charAt(0)}</span>}
                <div style={{ display: 'grid', gap: 2 }}>
                  <b>{profile?.name ?? 'LinkedIn account connected'}</b>
                  {profile?.headline && <span className="muted" style={{ fontSize: 13 }}>{profile.headline}</span>}
                  <span className="muted" style={{ fontSize: 12 }}>
                    Via LinkupAPI · {credits ? (credits.unlimited ? 'Unlimited plan' : `${(credits.credits ?? 0).toLocaleString('en-GB')} credits left`) : 'credits could not be read'}
                    {profile?.url && <> · <a href={profile.url} target="_blank" rel="noreferrer">Open profile</a></>}
                  </span>
                  {row.last_error && <span className="err-text" style={{ fontSize: 12 }}>Last error: {row.last_error}</span>}
                </div>
              </div>
            ) : (
              <div className="notice err">No LinkedIn account is connected. {ctx.canManage ? <Link href={`${base}/settings#linkupapi`}>Connect LinkupAPI under Settings</Link> : 'Ask an admin to connect LinkupAPI under Settings.'} to send connection requests and messages from playdesc.</div>
            )}
          </div>

          <div className="li-kpis">
            {kpis.map((k) => <Link key={k.label} href={k.href} className="li-kpi"><b>{typeof k.value === 'number' ? k.value.toLocaleString('en-GB') : k.value}</b><span>{k.label}</span></Link>)}
          </div>

          <div className="card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
              <h2 style={{ margin: 0 }}>Latest outreach</h2>
              {total > 0 && <Link href={`${li}/outreach`} style={{ fontSize: 13 }}>See all {total.toLocaleString('en-GB')} →</Link>}
            </div>
            {!recent?.length ? (
              <p className="muted" style={{ margin: 0 }}>
                No LinkedIn outreach yet. Open a person in the <Link href={base}>Opportunity Desk</Link> or on a company page and choose LinkedIn to send a connection request with a follow-up message.
              </p>
            ) : (
              <table className="plain">
                <thead><tr><th>Person</th><th>Company</th><th>Status</th><th>Updated</th></tr></thead>
                <tbody>
                  {recent.map((o: any) => (
                    <tr key={o.id}>
                      <td><b>{o.contacts?.full_name ?? '–'}</b>{o.contacts?.title && <div className="muted" style={{ fontSize: 12 }}>{o.contacts.title}</div>}</td>
                      <td>{o.companies ? <Link href={`${base}/companies/${o.companies.id}`}>{o.companies.name}</Link> : '–'}</td>
                      <td><StatusChip status={o.status} />{o.error && <div className="err-text" style={{ fontSize: 12 }}>{String(o.error).slice(0, 120)}</div>}</td>
                      <td className="muted" style={{ whiteSpace: 'nowrap' }}>{fmtDate(o.message_sent_at ?? o.connected_at ?? o.invited_at ?? o.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {withoutLi > 0 && (
            <div className="card">
              <h2>Find more people on LinkedIn</h2>
              <p className="muted" style={{ margin: 0 }}>
                {withoutLi.toLocaleString('en-GB')} contacts have no LinkedIn profile yet. On a <Link href={`${base}/companies`}>company page</Link> you can search LinkedIn for people by title (“Find people on LinkedIn”) and fill in company details from LinkedIn.
              </p>
            </div>
          )}
          <style>{LI_CSS}</style>
        </div></div>
      </div>
    </div>
  );
}
