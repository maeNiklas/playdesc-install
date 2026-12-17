import Link from 'next/link';
import { Suspense } from 'react';
import { TableSkeleton } from '../../../components/DirUi';
import { Pager } from '@/app/components/Pager';
import { ContactEmailField } from '../../../components/ContactEmailField';
import { ContactLinkedInField } from '../../../components/ContactLinkedInField';
import { getTenantContext } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { getEmailDefaults } from '@/lib/email-settings';
import { listIntegrations } from '@/lib/integrations';
import { blockMatcher, listBlocklist, markBlocked } from '@/lib/blocklist';
import { BlockedIcon } from '../../../components/BlockedIcon';
import { ContactEmailPrefs } from '../../../components/ContactEmailPrefs';
import { Sidebar } from '../../../components/Sidebar';
import { ContactBulkBar, RowCheck, SelectAll, SelectionProvider } from '../../../components/BulkSelect';
import { Avatar, Dash, DirHeader, SearchBox } from '../../../components/DirUi';

const I = {
  in: <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M4.98 3.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM3 9.5h4V21H3zM9.5 9.5h3.8v1.6h.05c.53-1 1.83-2.05 3.77-2.05 4.03 0 4.78 2.65 4.78 6.1V21h-4v-5.1c0-1.22-.02-2.78-1.7-2.78-1.7 0-1.96 1.33-1.96 2.7V21h-4z"/></svg>,
  mail: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>,
  phone: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/></svg>,
};

export const dynamic = 'force-dynamic';

const PAGE = 50;

export default async function ContactsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ q?: string; page?: string }> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const q = (sp.q ?? '').trim();
  const page = Math.max(1, parseInt(sp.page ?? '1', 10) || 1);
  const ctx = await getTenantContext(slug);
  return (
    <div className="app">
      <Sidebar email={ctx.email} isPlatformAdmin={ctx.isPlatformAdmin} memberships={ctx.memberships} tenant={ctx.tenant} canManage={ctx.canManage} active="contacts" />
      <div className="main">
        <div className="topbar"><div className="crumb"><span className="av" style={{ background: '#0369a1' }}>K</span>{ctx.tenant.name} · Contacts</div></div>
        <div className="page"><div className="page-inner wide dir">
          <DirHeader icon="👥" color="#0369a1" title="Contacts" subtitle="Everyone in your database – how to reach them and what is happening around them.">
            <form className="dir-tools" action="">
              <SearchBox value={q} placeholder="Search name, email or title…" />
              <button className="btn-primary">Search</button>
            </form>
          </DirHeader>
          <Suspense key={`${q}|${page}`} fallback={<TableSkeleton />}>
            <ContactsTable slug={slug} tenantId={ctx.tenant.id} q={q} page={page} canDelete={ctx.canManage} />
          </Suspense>
        </div></div>
      </div>
    </div>
  );
}

/** Tabellen hämtas för sig och strömmas in, så att meny och rubrik visas direkt. */
async function ContactsTable({ slug, tenantId, q, page, canDelete }: { slug: string; tenantId: string; q: string; page: number; canDelete: boolean }) {
  // Åtkomsten är redan kontrollerad (getTenantContext) – frågan går med servernyckeln och filtrerar på kunden,
  // så databasen slipper köra behörighetsregeln för varje rad.
  let query = createAdminClient().from('contacts')
    .select('id, full_name, title, email, phone, linkedin_url, email_language, email_sequence_steps, email_lookup_status, email_lookup_at, linkedin_lookup_status, linkedin_lookup_at, company:companies(id, name), events(id, title, summary, occurred_at)', { count: 'exact' })
    .eq('tenant_id', tenantId).order('full_name').range((page - 1) * PAGE, page * PAGE - 1)
    .order('occurred_at', { referencedTable: 'events', ascending: false }).limit(3, { referencedTable: 'events' });
  if (q) { const s = q.replace(/[%_,()]/g, ''); query = query.or(`full_name.ilike.%${s}%,email.ilike.%${s}%,title.ilike.%${s}%`); }
  const [{ data, count: total }, emailDefaults, integrations, blocklist] = await Promise.all([query, getEmailDefaults(tenantId), listIntegrations(tenantId), listBlocklist(tenantId)]);
  const clay = integrations.some((i) => i.provider === 'clay');
  const ai = integrations.some((i) => i.kind === 'ai') || Boolean(process.env.ANTHROPIC_API_KEY);
  const rows = (data ?? []) as any[];
  if (blocklist.length) markBlocked(rows, blockMatcher(blocklist));
  return (
    <>
      <SelectionProvider ids={rows.map((p) => p.id as string)}>
      <div className="dir-card">
        <div className="dir-summary"><b>{(total ?? rows.length).toLocaleString('sv-SE')}</b> contacts{q ? <> matching “{q}”</> : null}<span className="bulk-hint"> · Tick contacts to evaluate their companies' fit or delete several at once.</span></div>
        <ContactBulkBar slug={slug} canDelete={canDelete} ai={ai} crm={crmDelete(integrations)} />
        {rows.length === 0 ? (
          <div className="dir-empty">{q ? `No contacts match “${q}”.` : 'No contacts yet. They are created by webhooks (Clay & API) and MCP.'}</div>
        ) : (
          <div className="dir-scroll">
            <table className="dir-table">
              <thead><tr><th className="bulk-col"><SelectAll /></th><th>Person</th><th>Company</th><th>Reach</th><th>Latest signals</th><th>Email settings</th></tr></thead>
              <tbody>
                {rows.map((p) => {
                  const evs = ((p.events ?? []) as any[]).sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));
                  const named = /\p{L}/u.test(p.full_name ?? '');
                  return (
                    <tr key={p.id}>
                      <td className="bulk-col"><RowCheck id={p.id} label={named ? p.full_name : (p.email ?? 'contact')} /></td>
                      <td>
                        <div className="dir-who">
                          <Avatar name={named ? p.full_name : p.email} />
                          <div>
                            <span className="dir-name">{named ? p.full_name : <span className="muted" style={{ fontWeight: 500 }}>{p.email ? p.email.split('@')[0] : 'Name missing'}</span>}<BlockedIcon reason={p.blocked_reason} /></span>
                            {p.title && <span className="dir-sub" title={p.title}>{p.title}</span>}
                          </div>
                        </div>
                      </td>
                      <td>{p.company ? <span className="dir-co"><Avatar name={p.company.name} square size={24} /><Link href={`/t/${slug}/companies/${p.company.id}`}>{p.company.name}</Link></span> : <Dash />}</td>
                      <td>
                        <div className="dir-reach">
                          <div className="dir-reach-row">{I.in}<ContactLinkedInField slug={slug} contactId={p.id} url={p.linkedin_url} clay={clay} lookupStatus={p.linkedin_lookup_status} lookupAt={p.linkedin_lookup_at} /></div>
                          <div className="dir-reach-row">{I.mail}<ContactEmailField slug={slug} contactId={p.id} email={p.email} clay={clay} lookupStatus={p.email_lookup_status} lookupAt={p.email_lookup_at} /></div>
                          {p.phone && <div className="dir-reach-row">{I.phone}<a href={`tel:${p.phone.replace(/\s/g, '')}`}>{p.phone}</a></div>}
                        </div>
                      </td>
                      <td>
                        {evs.length ? (
                          <div className="dir-sig">
                            {evs.slice(0, 2).map((e) => <div key={e.id} className="dir-sig-item" title={e.summary ?? undefined}><span><b>{e.title}</b>{e.summary ? <span className="muted"> – {e.summary}</span> : null}</span></div>)}
                            {evs.length > 2 && <span className="dir-more">+ more</span>}
                          </div>
                        ) : <Dash />}
                      </td>
                      <td><ContactEmailPrefs slug={slug} contactId={p.id} language={p.email_language} steps={p.email_sequence_steps} defaults={emailDefaults} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <Pager basePath={`/t/${slug}/contacts`} params={{ q: q || undefined }} page={page} pageSize={PAGE} total={total ?? rows.length} />
      </div>
      </SelectionProvider>
    </>
  );
}

/** Raderingsvalet för det kopplade CRM:et, till bekräftelsefrågorna. */
function crmDelete(integrations: { provider: string; kind: string; config: Record<string, any> }[]) {
  const c = integrations.find((i) => i.kind === 'crm');
  return c ? { label: c.provider === 'hubspot' ? 'HubSpot' : 'Attio', on: c.config?.deleteInCrm === true } : null;
}
