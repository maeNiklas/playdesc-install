import Link from 'next/link';
import { getTenantContext } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { getLinkup, type LinkedInConversation } from '@/lib/linkup';
import { LinkedInSidebar } from '../../../../components/LinkedInSidebar';
import { LI_CSS, StatusChip } from '../shared';
import { Thread } from './Thread';

export const dynamic = 'force-dynamic';

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'messages', label: 'Messages' },
  { key: 'unread', label: 'Unread' },
  { key: 'accepted', label: 'Accepted requests' },
] as const;

type Accepted = { id: string; status: string; connected_at: string; message_send_at: string | null; message_sent_at: string | null; profile_url: string; contacts: any; companies: any };
type Item = { kind: 'msg'; at: string | null; c: LinkedInConversation } | { kind: 'acc'; at: string | null; a: Accepted };

function ago(iso: string | null) {
  if (!iso) return '';
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d < 7 ? `${d} d ago` : new Date(iso).toLocaleDateString('en-GB', { timeZone: 'Europe/Stockholm', day: 'numeric', month: 'short' });
}
const initials = (n: string) => n.split(/\s+/).map((w) => w[0]).filter(Boolean).slice(0, 2).join('').toUpperCase();

export default async function LinkedInInbox({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ f?: string; cursor?: string }> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getTenantContext(slug);
  const t = ctx.tenant.id;
  const base = `/t/${slug}`;
  const f = FILTERS.find((x) => x.key === sp.f)?.key ?? 'all';
  const db = createAdminClient();

  const li = await getLinkup(t);
  let convs: LinkedInConversation[] = [];
  let nextCursor: string | null = null;
  let liError: string | null = null;
  const wantMsgs = f !== 'accepted';
  const wantAcc = f === 'all' || f === 'accepted';
  const [inbox, accRes] = await Promise.all([
    wantMsgs && li?.accountId ? li.listInbox({ count: 30, cursor: sp.cursor ?? null, unreadOnly: f === 'unread' }).catch((e) => { liError = String(e?.message ?? e).slice(0, 200); return null; }) : Promise.resolve(null),
    wantAcc && !sp.cursor
      ? db.from('linkedin_outreach').select('id, status, connected_at, message_send_at, message_sent_at, profile_url, contacts(id, full_name, title), companies(id, name)')
          .eq('tenant_id', t).not('connected_at', 'is', null).order('connected_at', { ascending: false }).limit(f === 'accepted' ? 200 : 30)
      : Promise.resolve({ data: [] as Accepted[] }),
  ]);
  if (inbox) { convs = inbox.items; nextCursor = inbox.nextCursor; }
  const accepted = ((accRes as any).data ?? []) as Accepted[];

  // Koppla konversationer till kontakter i playdesc (på namn) så att man kan hoppa till bolaget.
  const names = [...new Set(convs.map((c) => c.name))];
  const { data: known } = names.length
    ? await db.from('contacts').select('id, full_name, company_id, companies(id, name, quarantined_at, quarantine_reason)').eq('tenant_id', t).in('full_name', names).limit(500)
    : { data: [] as any[] };
  const byName = new Map<string, any>();
  for (const k of known ?? []) if (!byName.has(k.full_name)) byName.set(k.full_name, k);

  const items: Item[] = [
    ...convs.map((c) => ({ kind: 'msg' as const, at: c.at, c })),
    ...accepted.map((a) => ({ kind: 'acc' as const, at: a.connected_at, a })),
  ].sort((x, y) => String(y.at ?? '').localeCompare(String(x.at ?? '')));
  const unread = convs.filter((c) => c.unread).length;
  const href = (k: string) => `${base}/linkedin/inbox${k === 'all' ? '' : `?f=${k}`}`;

  return (
    <div className="app">
      <LinkedInSidebar email={ctx.email} tenant={ctx.tenant} memberships={ctx.memberships} isPlatformAdmin={ctx.isPlatformAdmin} canManage={ctx.canManage} active="inbox" />
      <div className="main">
        <div className="topbar"><div className="crumb li-top"><span className="li-logo">in</span>LinkedIn · Inbox</div></div>
        <div className="page"><div className="page-inner">
          <div className="card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
              <h2 style={{ margin: 0 }}>Inbox</h2>
              <span className="muted" style={{ fontSize: 13 }}>Messages from LinkedIn and requests you sent from playdesc that were accepted</span>
            </div>
            <nav className="li-filters" style={{ marginTop: 12 }}>
              {FILTERS.map((x) => (
                <Link key={x.key} href={href(x.key)} aria-current={f === x.key ? 'page' : undefined}>
                  {x.label}{x.key === 'unread' && f !== 'accepted' && unread ? ` (${unread})` : ''}{x.key === 'accepted' && accepted.length && f !== 'messages' && f !== 'unread' ? ` (${accepted.length}${accepted.length >= 30 && f === 'all' ? '+' : ''})` : ''}
                </Link>
              ))}
            </nav>
          </div>

          {!li?.accountId && wantMsgs && (
            <div className="notice">LinkedIn is not connected, so messages can’t be shown. {ctx.canManage && <Link href={`${base}/settings#linkupapi`}>Connect LinkedIn →</Link>}</div>
          )}
          {liError && <div className="notice err">Could not load messages from LinkedIn right now: {liError}</div>}

          <div className="card ib-list">
            {!items.length ? (
              <div className="muted" style={{ padding: 16 }}>{f === 'accepted' ? 'No accepted connection requests yet. Requests you send from playdesc show up here once they are accepted.' : f === 'unread' ? 'No unread messages. 🎉' : 'Nothing here yet.'}</div>
            ) : items.map((it) => it.kind === 'msg' ? (
              <div key={`m-${it.c.id}`} className={`ib-row ${it.c.unread ? 'unread' : ''}`}>
                <Thread slug={slug} id={it.c.id} name={it.c.name} headline={it.c.headline} profileUrl={it.c.profileUrl}
                  warning={byName.get(it.c.name)?.companies?.quarantined_at ? `${byName.get(it.c.name).companies.name} is in quarantine${byName.get(it.c.name).companies.quarantine_reason ? ` – ${byName.get(it.c.name).companies.quarantine_reason}` : ''}.` : null}>
                  {it.c.picture ? <img className="ib-av" src={it.c.picture} alt="" /> : <span className="ib-av">{initials(it.c.name)}</span>}
                  <span className="ib-main">
                    <span className="ib-top"><b>{it.c.name}</b><span className="ib-kind msg">Message</span>{it.c.unread && <span className="ib-dot" aria-label="Unread" />}<span className="ib-time">{ago(it.at)}</span></span>
                    {it.c.headline && <span className="ib-sub">{it.c.headline}</span>}
                    <span className="ib-text">{it.c.fromMe && <span className="muted">You: </span>}{it.c.text}</span>
                  </span>
                </Thread>
                {byName.get(it.c.name)?.companies && (
                  <Link className="ib-co" href={`${base}/companies/${byName.get(it.c.name).companies.id}`}>{byName.get(it.c.name).companies.name} →</Link>
                )}
              </div>
            ) : (
              <div key={`a-${it.a.id}`} className="ib-row acc">
                <div className="ib-row-btn" style={{ cursor: 'default' }}>
                  <span className="ib-av acc">✓</span>
                  <span className="ib-main">
                    <span className="ib-top"><b>{it.a.contacts?.full_name ?? 'Contact'}</b><span className="ib-kind acc">Accepted your request</span><span className="ib-time">{ago(it.at)}</span></span>
                    {(it.a.contacts?.title || it.a.companies?.name) && <span className="ib-sub">{[it.a.contacts?.title, it.a.companies?.name].filter(Boolean).join(' · ')}</span>}
                    <span className="ib-text">
                      <StatusChip status={it.a.status} />{' '}
                      {it.a.status === 'message_sent' ? 'Your follow-up message has been sent.'
                        : it.a.status === 'message_scheduled' && it.a.message_send_at ? `Your message goes out ${new Date(it.a.message_send_at).toLocaleString('en-GB', { timeZone: 'Europe/Stockholm', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}.`
                        : it.a.status === 'connected' ? 'No message scheduled – a good time to write one.' : ''}
                    </span>
                  </span>
                </div>
                <span className="ib-links">
                  <a href={it.a.profile_url} target="_blank" rel="noopener noreferrer">LinkedIn ↗</a>
                  {it.a.companies?.id && <Link href={`${base}/companies/${it.a.companies.id}`}>{it.a.companies.name} →</Link>}
                </span>
              </div>
            ))}
          </div>
          {nextCursor && wantMsgs && (
            <div style={{ textAlign: 'center' }}><Link className="btn" href={`${base}/linkedin/inbox?${f !== 'all' ? `f=${f}&` : ''}cursor=${encodeURIComponent(nextCursor)}`}>Older messages →</Link></div>
          )}
        </div></div>
      </div>
      <style>{LI_CSS + IB_CSS}</style>
    </div>
  );
}

const IB_CSS = `
.ib-list { padding: 0; overflow: hidden; }
.ib-row { display: flex; align-items: center; gap: 10px; border-bottom: 1px solid var(--line); padding-right: 14px; }
.ib-row:last-child { border-bottom: 0; }
.ib-row:hover { background: #f8fafc; }
.ib-row.unread { background: #eff6ff; }
.ib-row-btn { flex: 1; min-width: 0; display: flex; gap: 12px; align-items: flex-start; text-align: left; background: none; border: 0; padding: 12px 14px; cursor: pointer; font: inherit; color: inherit; }
.ib-av { width: 44px; height: 44px; border-radius: 50%; object-fit: cover; flex: none; background: #dbeafe; color: #0a66c2; display: grid; place-items: center; font-weight: 700; }
.ib-av.acc { background: #dcfce7; color: #166534; font-size: 20px; }
.ib-main { flex: 1; min-width: 0; display: grid; gap: 2px; }
.ib-top { display: flex; align-items: center; gap: 8px; min-width: 0; }
.ib-top b { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ib-kind { font-size: 11px; font-weight: 600; padding: 1px 7px; border-radius: 999px; white-space: nowrap; }
.ib-kind.msg { background: #e8f1fb; color: #0a66c2; }
.ib-kind.acc { background: #dcfce7; color: #166534; }
.ib-dot { width: 8px; height: 8px; border-radius: 50%; background: #0a66c2; flex: none; }
.ib-time { margin-left: auto; font-size: 12px; color: var(--muted); white-space: nowrap; }
.ib-sub { font-size: 12px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ib-text { font-size: 13.5px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.ib-row.unread .ib-text { font-weight: 600; }
.ib-co, .ib-links a { font-size: 12.5px; white-space: nowrap; }
.ib-links { display: flex; flex-direction: column; gap: 4px; align-items: flex-end; }
.ib-thread { display: grid; gap: 10px; }
.ib-msg { display: grid; justify-items: start; gap: 3px; }
.ib-msg.me { justify-items: end; }
.ib-bubble { max-width: 80%; padding: 9px 12px; border-radius: 14px; background: #f1f5f9; white-space: pre-wrap; font-size: 14px; line-height: 1.45; }
.ib-msg.me .ib-bubble { background: #0a66c2; color: #fff; }
.ib-meta { font-size: 11.5px; color: var(--muted); }
.ib-reply { display: grid; gap: 8px; margin-top: 14px; padding-top: 14px; border-top: 1px solid var(--line); }
.ib-reply textarea { width: 100%; resize: vertical; font: inherit; padding: 10px 12px; border: 1px solid var(--line); border-radius: 10px; }
.ib-reply textarea:focus { outline: 2px solid #0a66c2; outline-offset: -1px; }
.ib-reply-foot { display: flex; justify-content: space-between; align-items: center; gap: 10px; font-size: 12px; flex-wrap: wrap; }
.ib-warn { padding: 8px 10px; border-radius: 8px; background: #fee2e2; color: #991b1b; font-size: 13px; }
`;
