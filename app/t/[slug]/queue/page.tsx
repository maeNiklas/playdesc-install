import Link from 'next/link';
import { Suspense } from 'react';
import { getTenantContext } from '@/lib/auth';
import { listIntegrations } from '@/lib/integrations';
import { listMailboxes } from '@/lib/mailbox';
import { loadQueue, type QueueSort } from '@/lib/outreach-queue';
import { dayOffName, nextSendTime } from '@/lib/work-hours';
import { getSendingSettings } from '@/lib/sending-settings';
import { Sidebar } from '../../../components/Sidebar';
import { QueueList } from './QueueList';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export default async function OutreachQueue({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ sort?: string }> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const sort: QueueSort = sp.sort === 'latest' ? 'latest' : 'hot';
  const ctx = await getTenantContext(slug);
  const rules = await getSendingSettings(ctx.tenant.id);
  const dayOff = dayOffName(rules.email.off);
  return (
    <div className="app">
      <Sidebar email={ctx.email} isPlatformAdmin={ctx.isPlatformAdmin} memberships={ctx.memberships} tenant={ctx.tenant} canManage={ctx.canManage} active="queue" />
      <div className="main">
        <div className="topbar"><div className="crumb"><span className="av" style={{ background: '#db2777' }}>Q</span>{ctx.tenant.name} · Outreach queue</div></div>
        <div className="page"><div className="page-inner wide">
          <div className="oq-head center">
            <div>
              <h1 style={{ margin: 0, fontSize: 22 }}>Who to reach out to</h1>
              <p className="muted" style={{ margin: '4px 0 0', fontSize: 13.5 }}>
                One person at a time. Leave them and go to the next, or <b>sync</b> to fetch the background and get suggested messages.{' '}
                {rules.queue.mode === 'sequence'
                  ? <>Email and LinkedIn go out as one sequence – LinkedIn {rules.queue.linkedinAfterDays} day{rules.queue.linkedinAfterDays === 1 ? '' : 's'} after the email.</>
                  : <>Email and LinkedIn are sent separately.</>}
                {ctx.canManage && <> <Link href={`/t/${slug}/settings?tab=sending`}>Change →</Link></>}
              </p>
            </div>
            <div className="oq-sort" role="tablist" aria-label="Sort">
              <Link href={`/t/${slug}/queue`} role="tab" aria-selected={sort === 'hot'} className={sort === 'hot' ? 'on' : ''}>🔥 Hottest</Link>
              <Link href={`/t/${slug}/queue?sort=latest`} role="tab" aria-selected={sort === 'latest'} className={sort === 'latest' ? 'on' : ''}>🕒 Latest</Link>
            </div>
          </div>
          {dayOff && <div className="notice">Today is a day off ({dayOff}). Nothing goes out today – what you send is queued, and emails go out from {nextSendTime(new Date(), rules.email).toLocaleString('en-GB', { timeZone: 'Europe/Stockholm', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}.</div>}
          <Suspense key={sort} fallback={<div className="oq-list">{[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="oq-row oq-skel"><span /><div><i /><i /></div></div>)}</div>}>
            <Rows slug={slug} sort={sort} tenantId={ctx.tenant.id} email={ctx.email} mode={rules.queue.mode} />
          </Suspense>
        </div></div>
      </div>
    </div>
  );
}

async function Rows({ slug, sort, tenantId, email, mode }: { slug: string; sort: QueueSort; tenantId: string; email: string; mode: 'sequence' | 'separate' }) {
  const [{ items, companies }, integrations, mailboxes] = await Promise.all([loadQueue(tenantId, sort), listIntegrations(tenantId), listMailboxes(email)]);
  const ai = integrations.some((i) => i.kind === 'ai') || Boolean(process.env.ANTHROPIC_API_KEY);
  if (!items.length) {
    return <div className="card" style={{ textAlign: 'center', padding: 32 }}><b>The queue is empty.</b><p className="muted" style={{ margin: '6px 0 0' }}>Nobody with an active signal is waiting – everyone has been contacted, skipped or lacks an email and LinkedIn profile.</p></div>;
  }
  return <QueueList slug={slug} items={items} companies={companies} sort={sort} mode={mode} aiEnabled={ai}
    mailboxes={mailboxes.map((m) => ({ id: m.id, address: m.mailbox_address, isDefault: m.is_default }))} />;
}
