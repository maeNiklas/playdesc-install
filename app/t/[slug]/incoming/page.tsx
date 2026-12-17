import Link from 'next/link';
import { getTenantContext } from '@/lib/auth';
import { getIntake } from '@/lib/intake';
import { EVENT_TYPES, TYPE_LABELS } from '@/lib/scoring';
import { createAdminClient } from '@/lib/supabase/admin';
import { Pager } from '../../../components/Pager';
import { Sidebar } from '../../../components/Sidebar';
import { IncomingSignal, RejectedItem, ReviewBar, type Draft, type IncomingEvent, type Rejected } from './Incoming';

export const dynamic = 'force-dynamic';
const PAGE = 30;

const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null);

/** Bästa gissning av fälten i ett avvisat anrop, som utgångspunkt för rättning. */
function draftFrom(p: any): Draft {
  const o = p && typeof p === 'object' ? p : {};
  const c = typeof o.company === 'object' && o.company ? o.company : {};
  const pe = (typeof o.contact === 'object' && o.contact) || (typeof o.person === 'object' && o.person) || {};
  const sg = (typeof o.signal === 'object' && o.signal) || (typeof o.event === 'object' && o.event) || {};
  const name = s(c.name) ?? s(typeof o.company === 'string' ? o.company : null) ?? s(o.company_name) ?? s(o.organization) ?? '';
  const domain = s(c.domain) ?? s(o.company_domain) ?? s(o.domain) ?? s(o.website);
  const pname = s(pe.full_name) ?? s(pe.name) ?? s(o.contact_name) ?? s(o.full_name);
  const email = s(pe.email) ?? s(o.contact_email) ?? s(o.email);
  const li = s(pe.linkedin_url) ?? s(o.contact_linkedin) ?? s(o.linkedin_url) ?? s(o.contact_linkedin_url);
  const type = String(s(sg.type) ?? s(o.signal_type) ?? s(o.type) ?? 'other').toLowerCase();
  const date = s(sg.date) ?? s(sg.occurred_at) ?? s(o.signal_date) ?? s(o.date);
  const d = date ? new Date(date) : new Date();
  const about = String(o.signal_about ?? o.about ?? sg.about ?? '').toLowerCase();
  return {
    about: ['contact', 'person'].includes(about) ? 'contact' : 'company',
    company: { name: name || domain || '', domain },
    person: pname || email || li ? { full_name: pname ?? '', email, linkedin_url: li, title: s(pe.title) ?? s(o.contact_title) } : null,
    title: s(sg.title) ?? s(o.signal_title) ?? s(o.title) ?? s(o.headline) ?? '',
    type: (EVENT_TYPES as readonly string[]).includes(type) ? type : 'other',
    date: (isNaN(d.getTime()) ? new Date() : d).toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' }),
    summary: s(sg.summary) ?? s(o.signal_summary) ?? s(o.summary) ?? s(o.description),
  };
}

export default async function IncomingPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ view?: string; page?: string }> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getTenantContext(slug);
  const t = ctx.tenant.id;
  const db = createAdminClient();
  const view = sp.view === 'all' || sp.view === 'rejected' ? sp.view : 'review';
  const page = Math.max(1, Number(sp.page) || 1);
  const since = new Date(Date.now() - 30 * 86400e3).toISOString();
  const types = EVENT_TYPES.map((k) => [k, TYPE_LABELS[k]] as [string, string]);

  const pendingQ = db.from('events').select('id', { count: 'exact', head: true }).eq('tenant_id', t).eq('review_status', 'pending');
  const rejectedQ = db.from('signal_log').select('id', { count: 'exact', head: true }).eq('tenant_id', t).in('status', ['rejected', 'error']).is('resolved_at', null).gte('received_at', since);
  const [{ count: pending }, { count: rejected }, intake] = await Promise.all([pendingQ, rejectedQ, getIntake(t)]);

  let events: IncomingEvent[] = [];
  let rejectedRows: Rejected[] = [];
  let total = 0;
  if (view === 'rejected') {
    const { data, count } = await db.from('signal_log').select('id, received_at, channel, channel_ref, status, error, payload', { count: 'exact' })
      .eq('tenant_id', t).in('status', ['rejected', 'error']).is('resolved_at', null).gte('received_at', since)
      .order('received_at', { ascending: false }).range((page - 1) * PAGE, page * PAGE - 1);
    total = count ?? 0;
    rejectedRows = (data ?? []).map((r: any) => ({ ...r, draft: draftFrom(r.payload) }));
  } else {
    let q = db.from('events').select('id, received_at, occurred_at, type, source, title, summary, url, details, subject, match, review_status, reviewed_by, raw, companies(id, name, domain), contacts(id, full_name, title, email, linkedin_url)', { count: 'exact' })
      .eq('tenant_id', t).order('received_at', { ascending: false }).range((page - 1) * PAGE, page * PAGE - 1);
    if (view === 'review') q = q.eq('review_status', 'pending');
    const { data, count } = await q;
    total = count ?? 0;
    events = (data ?? []).map((e: any) => ({
      id: e.id, received_at: e.received_at, occurred_at: e.occurred_at, type: e.type, title: e.title, summary: e.summary, url: e.url,
      details: e.details, subject: e.subject ?? 'company', review_status: e.review_status, reviewed_by: e.reviewed_by,
      channel: e.raw?.via ?? e.source, channel_ref: e.raw?.webhook ?? e.raw?.source ?? e.raw?.by ?? null,
      company: e.companies, contact: e.contacts, match: e.match,
    }));
  }
  const base = `/t/${slug}/incoming`;
  const tab = (k: string, label: string, n?: number | null) => (
    <Link href={k === 'review' ? base : `${base}?view=${k}`} aria-current={view === k ? 'page' : undefined}>{label}{n ? <span className="tab-n">{n}</span> : null}</Link>
  );

  return (
    <div className="app">
      <Sidebar email={ctx.email} isPlatformAdmin={ctx.isPlatformAdmin} memberships={ctx.memberships} tenant={ctx.tenant} canManage={ctx.canManage} active="incoming" />
      <div className="main">
        <div className="topbar"><div className="crumb"><span className="av" style={{ background: '#2563eb' }}>I</span>{ctx.tenant.name} · Incoming signals</div></div>
        <div className="tabsbar">
          {tab('review', 'Needs review', pending)}
          {tab('all', 'All incoming')}
          {tab('rejected', 'Rejected', rejected)}
        </div>
        <div className="page"><div className="page-inner">
          <p className="muted" style={{ margin: '0 0 12px' }}>
            {view === 'review' && <>Signals where playdesc created a new company or person, or matched on name rather than domain/email
              {intake.review === 'all' ? ' (you have chosen to review every signal)' : intake.review === 'off' ? ' – review is turned off, so nothing new lands here' : ''}.
              Check that each one landed on the right company and person, and correct it if not.</>}
            {view === 'all' && 'Every signal received, newest first. You can correct any of them.'}
            {view === 'rejected' && 'Calls from the last 30 days that could not be saved. Fix the fields and import them, or ignore them.'}
            {ctx.canManage && <> Rules for matching and review: <Link href={`/t/${slug}/settings?tab=intake`}>Settings → Signal intake</Link>.</>}
          </p>
          {view === 'review' && <div style={{ marginBottom: 12 }}><ReviewBar slug={slug} ids={events.map((e) => e.id)} /></div>}
          <div className="inc-list">
            {events.map((e) => <IncomingSignal key={e.id} slug={slug} e={e} types={types} />)}
            {rejectedRows.map((r) => <RejectedItem key={r.id} slug={slug} r={r} types={types} />)}
            {!events.length && !rejectedRows.length && (
              <div className="card muted">{view === 'review' ? 'Nothing to review – all incoming signals have landed on known companies and people. ✓' : view === 'rejected' ? 'No rejected calls. ✓' : 'No signals yet.'}</div>
            )}
          </div>
          <Pager basePath={base} params={{ view: view === 'review' ? undefined : view }} page={page} pageSize={PAGE} total={total} />
        </div></div>
      </div>
    </div>
  );
}
