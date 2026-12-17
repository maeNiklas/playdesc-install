import Link from 'next/link';
import { getTenantContext } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { LinkedInSidebar } from '../../../../components/LinkedInSidebar';
import { fmtDate, LI_CSS, StatusChip } from '../shared';
import { queueWithTemplate } from '../actions';
import { SelectAll } from '../SelectAll';

export const dynamic = 'force-dynamic';

const PAGE = 100;

export default async function LinkedInContacts({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ q?: string; show?: string; p?: string; ok?: string; err?: string }> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getTenantContext(slug);
  const t = ctx.tenant.id;
  const base = `/t/${slug}`;
  const db = createAdminClient();
  const page = Math.max(0, Number(sp.p ?? 0) || 0);
  const term = (sp.q ?? '').trim().replace(/[%,()]/g, ' ').slice(0, 80);

  const { data: templates } = await db.from('linkedin_templates').select('id, name').eq('tenant_id', t).order('updated_at', { ascending: false });
  // Personer som vi har haft LinkedIn-utskick till (senaste status per person).
  const { data: outs } = await db.from('linkedin_outreach').select('contact_id, status, created_at').eq('tenant_id', t).not('contact_id', 'is', null).order('created_at', { ascending: false }).limit(5000);
  const latest = new Map<string, { status: string; created_at: string }>();
  for (const o of outs ?? []) if (!latest.has(o.contact_id)) latest.set(o.contact_id, o);

  let q = db.from('contacts').select('id, full_name, title, linkedin_url, email, company_id, companies(name)', { count: 'exact' })
    .eq('tenant_id', t).not('linkedin_url', 'is', null);
  if (term) q = q.or(`full_name.ilike.%${term}%,title.ilike.%${term}%`);
  if (sp.show === 'contacted') q = q.in('id', [...latest.keys()].slice(0, 1000).length ? [...latest.keys()].slice(0, 1000) : ['00000000-0000-0000-0000-000000000000']);
  const { data: rows, count } = await q.order('full_name').range(page * PAGE, page * PAGE + PAGE - 1);
  const total = count ?? 0;
  const link = (o: Record<string, string | number | undefined>) => {
    const p = new URLSearchParams();
    const v: Record<string, string | number | undefined> = { q: sp.q, show: sp.show, ...o };
    for (const [k, x] of Object.entries(v)) if (x !== undefined && String(x) !== '' && String(x) !== '0') p.set(k, String(x));
    const s = p.toString();
    return `${base}/linkedin/contacts${s ? `?${s}` : ''}`;
  };

  return (
    <div className="app">
      <LinkedInSidebar email={ctx.email} tenant={ctx.tenant} memberships={ctx.memberships} isPlatformAdmin={ctx.isPlatformAdmin} canManage={ctx.canManage} active="contacts" />
      <div className="main">
        <div className="topbar"><div className="crumb li-top"><span className="li-logo">in</span>LinkedIn · Contacts</div></div>
        <div className="page"><div className="page-inner wide">
          <div className="card">
            <h2>Contacts in playdesc with a LinkedIn profile ({total.toLocaleString('en-GB')})</h2>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>People in your playdesc database (from your CRM, Clay and Source) that have a LinkedIn profile – not your whole LinkedIn network.</p>
            <form className="inline" style={{ gap: 8 }}>
              <input name="q" defaultValue={sp.q ?? ''} placeholder="Search name or title" style={{ maxWidth: 280 }} />
              {sp.show && <input type="hidden" name="show" value={sp.show} />}
              <button className="btn">Search</button>
            </form>
            <div className="li-filters">
              <Link href={link({ show: undefined, p: undefined })} aria-current={!sp.show ? 'page' : undefined}>Everyone</Link>
              <Link href={link({ show: 'contacted', p: undefined })} aria-current={sp.show === 'contacted' ? 'page' : undefined}>Contacted on LinkedIn ({latest.size})</Link>
            </div>
            {sp.ok && <div className="notice">{sp.ok} <Link href={`${base}/linkedin/outreach?status=queued`}>See the queue →</Link></div>}
            {sp.err && <div className="notice err">{sp.err}</div>}
            {!rows?.length ? <p className="muted" style={{ margin: 0 }}>No contacts found.</p> : (
              <form id="li-pick" action={queueWithTemplate.bind(null, slug, link({}))}>
              <div className="q-bar">
                <SelectAll formId="li-pick" />
                {templates?.length ? (
                  <span className="inline" style={{ gap: 8, marginLeft: 'auto' }}>
                    <select name="template_id" defaultValue={templates[0].id} aria-label="Message template">
                      {templates.map((tp) => <option key={tp.id} value={tp.id}>{tp.name}</option>)}
                    </select>
                    <button className="btn-primary">Add selected to queue</button>
                  </span>
                ) : <span className="muted" style={{ marginLeft: 'auto', fontSize: 13 }}><Link href={`${base}/linkedin/templates`}>Create a message template</Link> to send to the people you tick.</span>}
              </div>
              <table className="plain">
                <thead><tr><th></th><th>Name</th><th>Company</th><th>LinkedIn</th><th>Outreach</th></tr></thead>
                <tbody>
                  {rows.map((c: any) => {
                    const o = latest.get(c.id);
                    return (
                      <tr key={c.id}>
                        <td style={{ width: 28 }}><input type="checkbox" name="ids" value={c.id} aria-label={`Select ${c.full_name}`} disabled={!!o && ['queued', 'invite_pending', 'message_scheduled', 'sending'].includes(o.status)} /></td>
                        <td><b>{c.full_name}</b>{c.title && <div className="muted" style={{ fontSize: 12 }}>{c.title}</div>}</td>
                        <td>{c.company_id ? <Link href={`${base}/companies/${c.company_id}`}>{c.companies?.name ?? 'Company'}</Link> : '–'}</td>
                        <td><a href={c.linkedin_url} target="_blank" rel="noreferrer">Open profile ↗</a></td>
                        <td>{o ? <><StatusChip status={o.status} /> <span className="muted" style={{ fontSize: 12 }}>{fmtDate(o.created_at)}</span></>
                          : c.company_id ? <Link href={`${base}/companies/${c.company_id}`} style={{ fontSize: 13 }}>Reach out →</Link> : <span className="muted">–</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </form>
            )}
            {total > PAGE && (
              <div className="inline" style={{ gap: 8, fontSize: 13 }}>
                {page > 0 && <Link href={link({ p: page - 1 })}>← Previous</Link>}
                <span className="muted">{page * PAGE + 1}–{Math.min(total, (page + 1) * PAGE)} of {total.toLocaleString('en-GB')}</span>
                {(page + 1) * PAGE < total && <Link href={link({ p: page + 1 })}>Next →</Link>}
              </div>
            )}
          </div>
          <style>{LI_CSS + `
.q-bar { position: sticky; top: 0; z-index: 2; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 8px 10px; border: 1px solid var(--line); border-radius: 8px; background: var(--bg); margin-bottom: 6px; }
`}</style>
        </div></div>
      </div>
    </div>
  );
}
