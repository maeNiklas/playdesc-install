import Link from 'next/link';
import { getTenantContext } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { LinkedInSidebar } from '../../../../components/LinkedInSidebar';
import { fmtDate, LI_CSS, StatusChip } from '../shared';
import { queueWithTemplate } from '../actions';
import { SelectAll } from '../SelectAll';

export const dynamic = 'force-dynamic';

const PAGE = 100;

/** Rensar bort emojis och tecken så att namn som "–" räknas som saknade. */
function cleanName(n: string | null) {
  const t = (n ?? '').replace(/[^\p{L}\p{N}\s.'-]/gu, '').trim();
  return /\p{L}/u.test(t) ? t : null;
}
/** Namn ur LinkedIn-adressen (linkedin.com/in/anna-svensson-12ab → Anna Svensson) när namnet saknas. */
function nameFromUrl(url: string | null) {
  const slug = decodeURIComponent((url ?? '').match(/\/in\/([^/?#]+)/)?.[1] ?? '');
  const words = slug.split('-').filter((w) => /^\p{L}+$/u.test(w));
  return words.length ? words.slice(0, 3).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ') : null;
}
const initials = (n: string | null) => (n ? n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() : '?');
const PALETTE = [['#e8f1fb', '#0a66c2'], ['#fde8ef', '#be185d'], ['#e7f8ee', '#15803d'], ['#fff3e0', '#c2410c'], ['#efe9fd', '#6d28d9'], ['#e0f7fa', '#0e7490'], ['#fef9c3', '#a16207']];
function avatarColor(id: string) {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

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
              <div className="lc-list">
                {rows.map((c: any) => {
                  const o = latest.get(c.id);
                  const busy = !!o && ['queued', 'invite_pending', 'message_scheduled', 'sending'].includes(o.status);
                  const real = cleanName(c.full_name);
                  const name = real ?? nameFromUrl(c.linkedin_url);
                  const [bg, fg] = avatarColor(c.id);
                  return (
                    <label key={c.id} className={`lc-row${busy ? ' busy' : ''}`}>
                      <input type="checkbox" name="ids" value={c.id} aria-label={`Select ${name ?? 'contact'}`} disabled={busy} />
                      <span className="lc-av" style={{ background: bg, color: fg }}>{initials(name)}</span>
                      <span className="lc-who">
                        <b className={real ? '' : 'muted'} title={real ? undefined : 'Name taken from the LinkedIn address'}>{name ?? 'Name missing'}</b>
                        {c.title && <span className="lc-title">{c.title}</span>}
                      </span>
                      <span className="lc-co">
                        {c.company_id ? <Link href={`${base}/companies/${c.company_id}`} className="lc-chip" title={c.companies?.name ?? ''}>🏢 {c.companies?.name ?? 'Company'}</Link> : <span className="muted">–</span>}
                      </span>
                      <span className="lc-state">
                        {o ? <><StatusChip status={o.status} /><span className="muted" style={{ fontSize: 11 }}>{fmtDate(o.created_at)}</span></>
                          : <span className="lc-new">Not contacted</span>}
                      </span>
                      <span className="lc-acts">
                        <a href={c.linkedin_url} target="_blank" rel="noreferrer" className="lc-in" title="Open LinkedIn profile">in</a>
                        {!o && c.company_id && <Link href={`${base}/companies/${c.company_id}`} className="lc-btn">Reach out →</Link>}
                      </span>
                    </label>
                  );
                })}
              </div>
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
.lc-list { display: grid; gap: 6px; }
.lc-row { display: grid; grid-template-columns: 18px 40px minmax(0, 2.2fr) minmax(0, 1.6fr) minmax(0, 1.1fr) auto; align-items: center; gap: 12px; padding: 10px 14px; border: 1px solid var(--line); border-radius: 12px; background: var(--bg); cursor: pointer; transition: border-color .15s, box-shadow .15s, transform .15s; }
.lc-row:hover { border-color: #0a66c2; box-shadow: 0 4px 14px rgba(10, 102, 194, .10); transform: translateY(-1px); }
.lc-row:has(input:checked) { border-color: #0a66c2; background: #f3f8fd; }
.lc-row.busy { cursor: default; opacity: .85; }
.lc-row input { accent-color: #0a66c2; width: 16px; height: 16px; }
.lc-av { width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; font-weight: 700; font-size: 14px; letter-spacing: .02em; }
.lc-who { display: grid; min-width: 0; }
.lc-who b, .lc-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lc-title { font-size: 12px; color: var(--muted); }
.lc-co { min-width: 0; }
.lc-chip { display: inline-block; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; padding: 3px 10px; border-radius: 999px; background: var(--hover); color: inherit; text-decoration: none; }
.lc-chip:hover { background: #e8f1fb; color: #0a66c2; }
.lc-state { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; }
.lc-new { font-size: 12px; color: var(--muted); }
.lc-acts { display: flex; align-items: center; gap: 8px; justify-content: flex-end; }
.lc-in { width: 28px; height: 28px; border-radius: 6px; display: grid; place-items: center; background: #0a66c2; color: #fff !important; font-weight: 800; font-size: 13px; text-decoration: none; font-family: Arial, sans-serif; }
.lc-in:hover { background: #004182; }
.lc-btn { font-size: 12px; font-weight: 600; padding: 5px 12px; border-radius: 999px; border: 1px solid #0a66c2; color: #0a66c2; text-decoration: none; white-space: nowrap; }
.lc-btn:hover { background: #0a66c2; color: #fff; }
@media (max-width: 760px) { .lc-row { grid-template-columns: 18px 36px 1fr auto; } .lc-co, .lc-state { display: none; } }
.q-bar { position: sticky; top: 0; z-index: 2; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 8px 10px; border: 1px solid var(--line); border-radius: 8px; background: var(--bg); margin-bottom: 6px; }
`}</style>
        </div></div>
      </div>
    </div>
  );
}
