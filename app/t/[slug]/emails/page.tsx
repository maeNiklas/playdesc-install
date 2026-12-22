import Link from 'next/link';
import { getTenantContext } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { Pager } from '../../../components/Pager';
import { Sidebar } from '../../../components/Sidebar';
import { OpenEmail } from './OpenEmail';

export const dynamic = 'force-dynamic';
const PAGE = 50;
const UUID = /^[0-9a-f-]{36}$/i;

type SP = { q?: string; who?: string; reply?: string; from?: string; to?: string; contact?: string; company?: string; page?: string };

/** Midnatt svensk tid för ett datum (ÅÅÅÅ-MM-DD), eventuellt några dagar senare. */
function midnight(d: string | undefined, plus = 0): string | null {
  if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
  const utc = new Date(`${d}T00:00:00Z`);
  if (isNaN(utc.getTime())) return null;
  utc.setUTCDate(utc.getUTCDate() + plus);
  const offset = Number(utc.toLocaleString('en-GB', { timeZone: 'Europe/Stockholm', hour: '2-digit', hourCycle: 'h23' }));
  return new Date(utc.getTime() - offset * 3600_000).toISOString();
}

export default async function SentEmailsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<SP> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getTenantContext(slug);
  const db = createAdminClient();
  const t = ctx.tenant.id;
  const team = sp.who === 'team';
  const page = Math.max(1, Math.floor(Number(sp.page)) || 1);
  const q = (sp.q ?? '').trim();
  const contact = sp.contact && UUID.test(sp.contact) ? sp.contact : undefined;
  const company = sp.company && UUID.test(sp.company) ? sp.company : undefined;
  const from = midnight(sp.from), to = midnight(sp.to, 1);

  let list = db.from('email_log').select('*', { count: 'exact' }).eq('tenant_id', t).order('sent_at', { ascending: false }).order('id').range((page - 1) * PAGE, page * PAGE - 1);
  if (!team) list = list.eq('user_email', ctx.email);
  if (contact) list = list.eq('contact_id', contact);
  if (company) list = list.eq('company_id', company);
  if (from) list = list.gte('sent_at', from);
  if (to) list = list.lt('sent_at', to);
  if (sp.reply === 'yes') list = list.not('replied_at', 'is', null);
  if (sp.reply === 'no') list = list.is('replied_at', null);
  if (q) { const like = `%${q.replace(/[%_,()"\\]/g, ' ')}%`; list = list.or(`contact_name.ilike.${like},company_name.ilike.${like},to_email.ilike.${like},subject.ilike.${like}`); }

  const count = (since: string | null, replied = false) => {
    let c = db.from('email_log').select('id', { count: 'exact', head: true }).eq('tenant_id', t);
    if (!team) c = c.eq('user_email', ctx.email);
    if (since) c = c.gte('sent_at', since);
    if (replied) c = c.not('replied_at', 'is', null);
    return c.then((r) => r.count ?? 0);
  };
  const queue = db.from('scheduled_emails').select('id', { count: 'exact', head: true }).eq('tenant_id', t).eq('user_email', ctx.email);
  const [{ data: rows, count: total, error }, week, all, replied, { count: waiting }, who, firm] = await Promise.all([
    list, count(new Date(Date.now() - 7 * 86400e3).toISOString()), count(null), count(null, true), queue.eq('status', 'scheduled'),
    contact ? db.from('contacts').select('full_name').eq('tenant_id', t).eq('id', contact).maybeSingle().then((r) => r.data?.full_name as string | undefined) : undefined,
    company ? db.from('companies').select('name').eq('tenant_id', t).eq('id', company).maybeSingle().then((r) => r.data?.name as string | undefined) : undefined,
  ]);

  const base = `/t/${slug}/emails`;
  const current = { q: q || undefined, who: team ? 'team' : undefined, reply: sp.reply, from: sp.from, to: sp.to, contact, company };
  const link = (patch: Partial<Record<keyof SP, string | undefined>>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...current, ...patch })) if (v) p.set(k, v);
    const s = p.toString();
    return s ? `${base}?${s}` : base;
  };
  const filtered = Boolean(q || sp.reply || from || to || contact || company);
  const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { timeZone: 'Europe/Stockholm', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

  return (
    <div className="app">
      <Sidebar email={ctx.email} isPlatformAdmin={ctx.isPlatformAdmin} memberships={ctx.memberships} tenant={ctx.tenant} canManage={ctx.canManage} active="emails" />
      <div className="main">
        <div className="topbar"><div className="crumb"><span className="av" style={{ background: '#be185d' }}>✉</span>{ctx.tenant.name} · Sent emails</div></div>
        <div className="page"><div className="page-inner wide">
          <div className="card">
            <h2>Sent emails</h2>
            <p className="muted" style={{ margin: '0 0 12px' }}>
              Every email sent from playdesc. Click a subject to read the whole email. Replies are looked for in your mailbox for 30 days after sending.
            </p>
            <div className="slog-stats">
              <div><b>{all}</b><span>sent in total{team ? ' by the team' : ''}</span></div>
              <div><b>{week}</b><span>sent last 7 days</span></div>
              <div><b style={{ color: replied ? 'var(--ok)' : undefined }}>{replied}</b><span>got a reply{all ? ` (${Math.round((replied / all) * 100)}%)` : ''}</span></div>
              <div><b>{waiting ?? 0}</b><span>of yours waiting to be sent · <Link href={`/t/${slug}/mailbox`}>see them</Link></span></div>
            </div>
          </div>

          <div className="card">
            <form className="slog-filters" action={base}>
              <input name="q" defaultValue={q} placeholder="Search person, company, address or subject" aria-label="Search" />
              <select name="who" defaultValue={team ? 'team' : ''} aria-label="Sender"><option value="">Sent by me</option><option value="team">Whole team</option></select>
              <select name="reply" defaultValue={sp.reply ?? ''} aria-label="Reply"><option value="">With and without reply</option><option value="yes">Replied</option><option value="no">No reply</option></select>
              <label className="sent-date">From <input type="date" name="from" defaultValue={from ? sp.from : ''} /></label>
              <label className="sent-date">To <input type="date" name="to" defaultValue={to ? sp.to : ''} /></label>
              {contact && <input type="hidden" name="contact" value={contact} />}
              {company && <input type="hidden" name="company" value={company} />}
              <button className="btn-primary">Search</button>
              {filtered && <Link className="btn" href={team ? `${base}?who=team` : base}>Clear</Link>}
            </form>
            {(contact || company) && (
              <div className="slog-refs">
                {contact && <Link className="chip on" href={link({ contact: undefined })}>Only {who ?? 'this person'} ✕</Link>}
                {company && <Link className="chip on" href={link({ company: undefined })}>Only {firm ?? 'this company'} ✕</Link>}
              </div>
            )}
            {error ? <div className="notice err">Could not load the list: {error.message}</div> : !rows?.length ? (
              <p className="empty">{filtered ? 'No emails match.' : 'No emails have been sent from playdesc yet.'}</p>
            ) : (
              <table className="plain">
                <thead><tr><th>Sent</th><th>To</th><th>Company</th><th>Subject</th><th>Reply</th>{team && <th>Sent by</th>}</tr></thead>
                <tbody>
                  {rows.map((r: any) => {
                    const mine = r.user_email === ctx.email;
                    return (
                      <tr key={r.id}>
                        <td className="muted" style={{ whiteSpace: 'nowrap' }}>{when(r.sent_at)}</td>
                        <td>{r.contact_id && r.contact_name ? <Link href={link({ contact: r.contact_id })} title="Show only this person"><b>{r.contact_name}</b></Link> : null}<div className="muted" style={{ fontSize: 12 }}>{r.to_email}</div></td>
                        <td>{r.company_id ? <Link href={link({ company: r.company_id })} title="Show only this company">{r.company_name}</Link> : '–'}</td>
                        <td>{mine ? <OpenEmail slug={slug} row={{
                          id: r.id, to: r.to_email, from: r.from_address, name: r.contact_name, subject: r.subject ?? '', sent: when(r.sent_at),
                          replied: r.replied_at ? when(r.replied_at) : null, reply: r.reply_snippet, companyId: r.company_id, company: r.company_name,
                        }} /> : r.subject}</td>
                        <td style={{ whiteSpace: 'nowrap' }}>{r.replied_at ? <b style={{ color: 'var(--ok)' }}>✓ {when(r.replied_at)}</b> : <span className="muted">{r.reply_checked_at ? 'No reply' : 'Not checked yet'}</span>}</td>
                        {team && <td className="muted" style={{ fontSize: 12 }}>{r.user_email}</td>}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
            <Pager basePath={base} params={current} page={page} pageSize={PAGE} total={total ?? 0} />
          </div>
        </div></div>
      </div>
    </div>
  );
}
