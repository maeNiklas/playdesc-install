import Link from 'next/link';
import { getTenantContext } from '@/lib/auth';
import { Sidebar } from '../../../components/Sidebar';
import { Pager } from '../../../components/Pager';

export const dynamic = 'force-dynamic';
const PAGE = 100;

const CHANNELS: Record<string, string> = { webhook: 'Webhook', clay: 'Clay', api: 'API', mcp: 'Claude/ChatGPT (MCP)' };
const STATUS: Record<string, { label: string; color: string; hint: string }> = {
  created: { label: 'New signal', color: 'var(--ok)', hint: 'Saved as a new signal' },
  updated: { label: 'Updated', color: 'var(--cool)', hint: 'An existing signal (same id) was updated' },
  duplicate: { label: 'Duplicate', color: 'var(--off)', hint: 'Already existed – not saved again' },
  rejected: { label: 'Rejected', color: 'var(--warm)', hint: 'The data was not valid – nothing saved' },
  error: { label: 'Error', color: 'var(--hot)', hint: 'Something failed when saving' },
};

export default async function SignalLogPage({ params, searchParams }: {
  params: Promise<{ slug: string }>; searchParams: Promise<{ channel?: string; status?: string; q?: string; ref?: string; page?: string }>;
}) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getTenantContext(slug);
  const db = ctx.supabase;
  const t = ctx.tenant.id;
  const page = Math.max(1, Number(sp.page) || 1);
  const q = (sp.q ?? '').trim();

  let list = db.from('signal_log').select('id, received_at, channel, channel_ref, status, event_id, company_id, company_name, title, error, payload', { count: 'exact' })
    .eq('tenant_id', t).order('received_at', { ascending: false }).range((page - 1) * PAGE, page * PAGE - 1);
  if (sp.channel && CHANNELS[sp.channel]) list = list.eq('channel', sp.channel);
  if (sp.status && STATUS[sp.status]) list = list.eq('status', sp.status);
  if (sp.ref) list = list.eq('channel_ref', sp.ref);
  if (q) { const like = `%${q.replace(/[%_,()]/g, ' ')}%`; list = list.or(`company_name.ilike.${like},title.ilike.${like},error.ilike.${like}`); }

  const day = new Date(Date.now() - 86400e3).toISOString();
  const week = new Date(Date.now() - 7 * 86400e3).toISOString();
  const cnt = (since: string, status?: string) => {
    let c = db.from('signal_log').select('id', { count: 'exact', head: true }).eq('tenant_id', t).gte('received_at', since);
    if (status) c = c.eq('status', status);
    return c.then((r) => r.count ?? 0);
  };
  const [{ data: rows, count: total }, d, dNew, dBad, w, wNew, wBad, { data: refs }] = await Promise.all([
    list, cnt(day), cnt(day, 'created'), Promise.all([cnt(day, 'rejected'), cnt(day, 'error')]).then(([a, b]) => a + b),
    cnt(week), cnt(week, 'created'), Promise.all([cnt(week, 'rejected'), cnt(week, 'error')]).then(([a, b]) => a + b),
    db.from('signal_log').select('channel, channel_ref').eq('tenant_id', t).gte('received_at', week).not('channel_ref', 'is', null).limit(1000),
  ]);
  const sources = [...new Map((refs ?? []).map((r: any) => [`${r.channel}|${r.channel_ref}`, r])).values()] as { channel: string; channel_ref: string }[];
  const base = `/t/${slug}/signal-log`;
  const link = (patch: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ channel: sp.channel, status: sp.status, q: sp.q, ref: sp.ref, ...patch })) if (v) p.set(k, v);
    const s = p.toString();
    return s ? `${base}?${s}` : base;
  };
  const when = (iso: string) => new Date(iso).toLocaleString('sv-SE', { timeZone: 'Europe/Stockholm' }).slice(0, 16);

  return (
    <div className="app">
      <Sidebar email={ctx.email} isPlatformAdmin={ctx.isPlatformAdmin} memberships={ctx.memberships} tenant={ctx.tenant} canManage={ctx.canManage} active="signal-log" />
      <div className="main">
        <div className="topbar"><div className="crumb"><span className="av" style={{ background: '#7c3aed' }}>L</span>{ctx.tenant.name} · Signal log</div></div>
        <div className="page"><div className="page-inner wide">
          <div className="card">
            <h2>Signal log</h2>
            <p className="muted" style={{ margin: '0 0 12px' }}>
              Everything that arrives as a signal for {ctx.tenant.name} – from Clay, webhooks, your own systems (API) and Claude/ChatGPT – including calls that were rejected, with the exact data that was sent. Kept for 90 days.
              {ctx.canManage && <> Set up sources under <Link href={`/t/${slug}/settings?tab=webhooks`}>Settings → Webhooks</Link> and <Link href={`/t/${slug}/settings?tab=system`}>Own systems (API)</Link>.</>}
            </p>
            <div className="slog-stats">
              <div><b>{d}</b><span>received 24 h</span></div>
              <div><b style={{ color: 'var(--ok)' }}>{dNew}</b><span>new signals 24 h</span></div>
              <div><b style={{ color: dBad ? 'var(--hot)' : undefined }}>{dBad}</b><span>rejected/errors 24 h</span></div>
              <div><b>{w}</b><span>received 7 days</span></div>
              <div><b style={{ color: 'var(--ok)' }}>{wNew}</b><span>new signals 7 days</span></div>
              <div><b style={{ color: wBad ? 'var(--hot)' : undefined }}>{wBad}</b><span>rejected/errors 7 days</span></div>
            </div>
          </div>

          <div className="card">
            <form className="slog-filters" action={base}>
              <input name="q" defaultValue={q} placeholder="Search company, title or error" aria-label="Search" />
              <select name="channel" defaultValue={sp.channel ?? ''} aria-label="Source">
                <option value="">All sources</option>
                {Object.entries(CHANNELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
              <select name="status" defaultValue={sp.status ?? ''} aria-label="Result">
                <option value="">All results</option>
                {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </select>
              {sp.ref && <input type="hidden" name="ref" value={sp.ref} />}
              <button className="btn-primary">Filter</button>
              {(q || sp.channel || sp.status || sp.ref) && <Link className="btn" href={base}>Clear</Link>}
            </form>
            {sources.length > 0 && (
              <div className="slog-refs">
                <span className="muted">Senders last 7 days:</span>
                {sources.map((r) => (
                  <Link key={`${r.channel}|${r.channel_ref}`} className={`chip ${sp.ref === r.channel_ref ? 'on' : ''}`} href={link({ ref: sp.ref === r.channel_ref ? undefined : r.channel_ref, page: undefined })}>
                    {CHANNELS[r.channel] ?? r.channel}: {r.channel_ref}
                  </Link>
                ))}
              </div>
            )}

            <div className="preview">
              <table className="plain slog">
                <thead><tr><th>Received</th><th>Source</th><th>Result</th><th>Company</th><th>Signal</th></tr></thead>
                <tbody>
                  {(rows ?? []).map((r: any) => {
                    const st = STATUS[r.status] ?? STATUS.error;
                    return (
                      <tr key={r.id}>
                        <td className="muted" style={{ whiteSpace: 'nowrap' }}>{when(r.received_at)}</td>
                        <td><b>{CHANNELS[r.channel] ?? r.channel}</b>{r.channel_ref && <div className="muted" style={{ fontSize: 12 }}>{r.channel_ref}</div>}</td>
                        <td title={st.hint}><span style={{ color: st.color, fontWeight: 600, whiteSpace: 'nowrap' }}>● {st.label}</span></td>
                        <td>{r.company_id ? <Link href={`/t/${slug}/companies/${r.company_id}`}>{r.company_name ?? 'Company'}</Link> : r.company_name ?? <span className="muted">–</span>}</td>
                        <td style={{ minWidth: 260 }}>
                          {r.title ?? <span className="muted">(no title)</span>}
                          {r.error && <div className="err-text" style={{ fontSize: 12 }}>{r.error}</div>}
                          {r.payload != null && (
                            <details className="slog-raw"><summary>Data received</summary><pre>{JSON.stringify(r.payload, null, 2)}</pre></details>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {!rows?.length && <tr><td colSpan={5} className="muted">{q || sp.channel || sp.status || sp.ref ? 'Nothing matches the filter.' : 'Nothing received yet. Signals show up here as soon as a source sends them.'}</td></tr>}
                </tbody>
              </table>
            </div>
            <Pager basePath={base} params={{ channel: sp.channel, status: sp.status, q: sp.q, ref: sp.ref }} page={page} pageSize={PAGE} total={total ?? 0} />
          </div>
        </div></div>
      </div>
    </div>
  );
}
