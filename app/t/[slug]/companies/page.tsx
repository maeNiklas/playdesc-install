import Link from 'next/link';
import { Suspense } from 'react';
import { TableSkeleton } from '../../../components/DirUi';
import { Pager } from '@/app/components/Pager';
import { listIntegrations } from '@/lib/integrations';
import { createAdminClient } from '@/lib/supabase/admin';
import { getSourcingSettings } from '@/lib/signal-sourcing';
import { AddHyperfocus, HyperfocusButton } from '../../../components/Hyperfocus';
import { getTenantContext } from '@/lib/auth';
import { FitRing } from '../../../components/FitRing';
import { BulkFit } from './FitButtons';
import { UnfollowedList } from './Unfollowed';
import { CompanyBulkBar, RowCheck, SelectAll, SelectionProvider } from '../../../components/BulkSelect';
import { Sidebar } from '../../../components/Sidebar';
import { Avatar, CountBadge, Dash, DirHeader, SearchBox } from '../../../components/DirUi';

export const dynamic = 'force-dynamic';

const PAGE = 50;
export const maxDuration = 300;

export default async function CompaniesPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ q?: string; sort?: string; page?: string; audience?: string; unfollowed?: string; quarantine?: string; focus?: string }> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const q = (sp.q ?? '').trim();
  const sort = sp.sort === 'fit' ? 'fit' : 'name';
  const page = Math.max(1, parseInt(sp.page ?? '1', 10) || 1);
  const unfollowed = sp.unfollowed === '1';
  const quarantine = !unfollowed && sp.quarantine === '1';
  const focus = !unfollowed && !quarantine && sp.focus === '1';
  const audience = !unfollowed && !quarantine && !focus && sp.audience === '1';
  const ctx = await getTenantContext(slug);
  return (
    <div className="app">
      <Sidebar email={ctx.email} isPlatformAdmin={ctx.isPlatformAdmin} memberships={ctx.memberships} tenant={ctx.tenant} canManage={ctx.canManage} active="companies" />
      <div className="main">
        <div className="topbar"><div className="crumb"><span className="av" style={{ background: '#0f766e' }}>B</span>{ctx.tenant.name} · Companies</div></div>
        <div className="page"><div className="page-inner wide dir">
          <DirHeader icon="🏢" color="#0f766e" title="Companies" subtitle="Every account in your database, graded against your ideal customer profile.">
            <form className="dir-tools" action="">
              <SearchBox value={q} placeholder="Search name, domain or country…" />
              {sort === 'fit' && <input type="hidden" name="sort" value="fit" />}
              {audience && <input type="hidden" name="audience" value="1" />}
              {unfollowed && <input type="hidden" name="unfollowed" value="1" />}
              {quarantine && <input type="hidden" name="quarantine" value="1" />}
              {focus && <input type="hidden" name="focus" value="1" />}
              <button className="btn-primary">Search</button>
            </form>
            <nav className="dir-seg" aria-label="Sort">
              <Link href={`/t/${slug}/companies${q ? `?q=${encodeURIComponent(q)}` : ''}`} aria-current={sort === 'name' && !audience && !unfollowed && !quarantine && !focus ? 'true' : undefined}>A–Z</Link>
              <Link href={`/t/${slug}/companies?sort=fit${q ? `&q=${encodeURIComponent(q)}` : ''}`} aria-current={sort === 'fit' && !audience && !unfollowed && !quarantine && !focus ? 'true' : undefined}>Best fit</Link>
              <Link href={`/t/${slug}/companies?focus=1${q ? `&q=${encodeURIComponent(q)}` : ''}`} aria-current={focus ? 'true' : undefined}>★ Hyperfocus</Link>
              <Link href={`/t/${slug}/companies?audience=1${q ? `&q=${encodeURIComponent(q)}` : ''}`} aria-current={audience ? 'true' : undefined}>Signal Sourcing</Link>
              <Link href={`/t/${slug}/companies?unfollowed=1${q ? `&q=${encodeURIComponent(q)}` : ''}`} aria-current={unfollowed ? 'true' : undefined}>Not followed</Link>
              <Link href={`/t/${slug}/companies?quarantine=1${q ? `&q=${encodeURIComponent(q)}` : ''}`} aria-current={quarantine ? 'true' : undefined}>⛔ Quarantine</Link>
            </nav>
          </DirHeader>
          <Suspense key={`${q}|${page}|${sort}|${audience}|${unfollowed}|${quarantine}|${focus}`} fallback={<TableSkeleton />}>
            {unfollowed
              ? <UnfollowedTable slug={slug} tenantId={ctx.tenant.id} q={q} canDelete={ctx.canManage} />
              : <CompaniesTable slug={slug} tenantId={ctx.tenant.id} q={q} page={page} sort={sort} audience={audience} quarantine={quarantine} focus={focus} canDelete={ctx.canManage} />}
          </Suspense>
        </div></div>
      </div>
    </div>
  );
}

/** Bolag som inte följs längre – kan följas igen eller raderas. */
async function UnfollowedTable({ slug, tenantId, q, canDelete }: { slug: string; tenantId: string; q: string; canDelete: boolean }) {
  let query = createAdminClient().from('companies')
    .select('id, name, domain, country, unfollowed_at, unfollowed_by, contacts(count), events(count)', { count: 'exact' })
    .eq('tenant_id', tenantId).not('unfollowed_at', 'is', null).order('unfollowed_at', { ascending: false }).limit(1000);
  if (q) { const s = q.replace(/[%_,()]/g, ''); query = query.or(`name.ilike.%${s}%,domain.ilike.%${s}%,country.ilike.%${s}%`); }
  const [{ data, count }, integrations] = await Promise.all([query, listIntegrations(tenantId)]);
  const rows = ((data ?? []) as any[]).map((c) => ({ id: c.id, name: c.name, domain: c.domain, country: c.country, unfollowed_at: c.unfollowed_at, unfollowed_by: c.unfollowed_by, signals: c.events?.[0]?.count ?? 0, contacts: c.contacts?.[0]?.count ?? 0 }));
  return (
    <div className="dir-card">
      <div className="dir-summary"><b>{(count ?? rows.length).toLocaleString('sv-SE')}</b> companies you no longer follow{q ? <> matching “{q}”</> : null} – they are not searched by Signal Sourcing.</div>
      <UnfollowedList slug={slug} rows={rows} canDelete={canDelete} crm={crmDelete(integrations)} />
    </div>
  );
}

/** Tabellen hämtas för sig och strömmas in, så att meny och rubrik visas direkt. */
async function CompaniesTable({ slug, tenantId, q, page, sort, audience, quarantine = false, focus = false, canDelete }: { slug: string; tenantId: string; q: string; page: number; sort: 'name' | 'fit'; audience: boolean; quarantine?: boolean; focus?: boolean; canDelete: boolean }) {
  // Åtkomsten är redan kontrollerad – servernyckeln slipper behörighetsregeln per rad (även i räkningarna).
  const db = createAdminClient();
  let query = db.from('companies')
    .select('id, name, domain, country, description, fit_grade, fit_score, fit_summary, fit_disqualified, is_reference, in_sourcing, hyperfocus_at, sourced_at, unfollowed_at, quarantined_at, quarantine_reason, contacts(count), events(count)', { count: 'exact' })
    .eq('tenant_id', tenantId).range((page - 1) * PAGE, page * PAGE - 1);
  query = sort === 'fit' ? query.order('fit_score', { ascending: false, nullsFirst: false }).order('name') : query.order('name');
  if (audience) query = query.eq('in_sourcing', true);
  if (focus) query = query.not('hyperfocus_at', 'is', null);
  if (quarantine) query = query.not('quarantined_at', 'is', null);
  if (q) {
    const s = q.replace(/[%_,()]/g, '');
    // I hyperfokuslistan träffar sökningen även anteckningarna.
    const hits = focus && s.trim() ? (await db.from('company_notes').select('company_id').eq('tenant_id', tenantId).ilike('body', `%${s}%`).limit(200)).data ?? [] : [];
    const ids = [...new Set(hits.map((h) => h.company_id as string))];
    query = query.or(`name.ilike.%${s}%,domain.ilike.%${s}%,country.ilike.%${s}%${ids.length ? `,id.in.(${ids.join(',')})` : ''}`);
  }
  const [{ data, count: total }, { data: unscored }, integrations] = await Promise.all([
    query,
    db.from('companies').select('id').eq('tenant_id', tenantId).is('fit_score', null).order('name').limit(500),
    listIntegrations(tenantId),
  ]);
  const ai = integrations.some((i) => i.kind === 'ai') || Boolean(process.env.ANTHROPIC_API_KEY);
  const rows = (data ?? []) as any[];
  // I hyperfokuslistan visas senaste anteckningen och hur bevakningen går.
  const latestNote = new Map<string, string>();
  const [notes, sourcing] = focus ? await Promise.all([
    rows.length ? db.from('company_notes').select('company_id, body').eq('tenant_id', tenantId).in('company_id', rows.map((c) => c.id)).order('created_at', { ascending: false }).limit(1000) : null,
    getSourcingSettings(tenantId),
  ]) : [null, null];
  for (const n of notes?.data ?? []) if (!latestNote.has(n.company_id)) latestNote.set(n.company_id, n.body);
  return (
    <>
      {focus && <div className="dir-card hf-panel">
        <AddHyperfocus slug={slug} />
        {sourcing && !sourcing.enabled
          ? <div className="notice err" style={{ margin: 0 }}>Signal Sourcing is turned off, so these companies are not searched automatically. <Link href={`/t/${slug}/signal-sourcing`}>Turn it on →</Link></div>
          : sourcing && <p className="muted" style={{ margin: 0, fontSize: 13 }}>Watched more closely: searched first and {sourcing.focus_recheck_days === 1 ? 'every day' : `every ${sourcing.focus_recheck_days} days`} (others every {sourcing.recheck_days} days), for all signal types, and no signal is hidden as too weak. Searches count towards your daily limits. <Link href={`/t/${slug}/signal-sourcing`}>Change →</Link></p>}
      </div>}
      <BulkFit slug={slug} ids={(unscored ?? []).map((u) => u.id)} enabled={Boolean(ai)} />
      <SelectionProvider ids={rows.map((c) => c.id as string)}>
      <div className="dir-card">
        <div className="dir-summary"><b>{(total ?? rows.length).toLocaleString('sv-SE')}</b> companies{q ? <> matching “{q}”</> : null}<span className="bulk-hint"> · Tick companies to evaluate fit, change Signal Sourcing or delete several at once.</span></div>
        <CompanyBulkBar slug={slug} canDelete={canDelete} ai={Boolean(ai)} crm={crmDelete(integrations)} />
        {rows.length === 0 ? (
          <div className="dir-empty">{q ? `No companies match “${q}”.` : focus ? 'No companies in hyperfocus yet. Add them above, or click the star next to a company in the list.' : 'No companies yet. They are created by webhooks (Clay & API) and MCP.'}</div>
        ) : (
          <div className="dir-scroll">
            <table className="dir-table">
              <thead><tr><th className="bulk-col"><SelectAll /></th><th>Company</th><th>ICP fit</th><th>Country</th><th>About</th><th className="num">Signals</th><th className="num">Contacts</th></tr></thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.id}>
                    <td className="bulk-col"><RowCheck id={c.id} label={c.name} /></td>
                    <td>
                      <div className="dir-who">
                        <HyperfocusButton slug={slug} companyId={c.id} name={c.name} on={Boolean(c.hyperfocus_at)} compact />
                        <Avatar name={c.name} square size={36} />
                        <div>
                          <Link className="dir-name" href={`/t/${slug}/companies/${c.id}`}>{c.name}</Link>
                          {c.domain ? <a className="dir-sub" href={`https://${c.domain}`} target="_blank" rel="noreferrer">{c.domain} ↗</a> : <span className="dir-sub">No domain</span>}
                          {c.hyperfocus_at && <span className="dir-tag focus">★ Hyperfocus</span>}
                          {latestNote.has(c.id) && <span className="hf-preview" title={latestNote.get(c.id)}>📝 {latestNote.get(c.id)}</span>}
                          {focus && <span className="dir-sub">{c.sourced_at ? `Last searched ${new Date(c.sourced_at).toLocaleString('en-GB', { timeZone: 'Europe/Stockholm', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : 'Not searched yet – first in line'}</span>}
                          {c.quarantined_at && <span className="dir-tag quar" title={`Do not contact: ${c.quarantine_reason ?? ''}`}>⛔ Quarantine – {c.quarantine_reason}</span>}
                          {c.is_reference && <span className="dir-tag ref">★ Reference</span>}
                          {c.in_sourcing && <span className="dir-tag ref" title="In the Signal Sourcing audience">◎ Signal Sourcing</span>}
                          {c.fit_disqualified && <span className="dir-tag bad">Disqualified</span>}
                          {c.unfollowed_at && <span className="dir-tag bad" title="You stopped following this company">Not followed</span>}
                        </div>
                      </div>
                    </td>
                    <td title={c.fit_summary ?? undefined} style={{ width: 90 }}><FitRing grade={c.fit_grade} score={c.fit_score} size={40} /></td>
                    <td>{c.country ? <span className="dir-country">{c.country}</span> : <Dash />}</td>
                    <td>{c.description ? <span className="dir-desc" title={c.description}>{c.description}</span> : <Dash />}</td>
                    <td className="num"><CountBadge n={c.events?.[0]?.count ?? 0} label="signals" /></td>
                    <td className="num"><CountBadge n={c.contacts?.[0]?.count ?? 0} label="contacts" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager basePath={`/t/${slug}/companies`} params={{ q: q || undefined, sort: sort === 'fit' ? 'fit' : undefined, audience: audience ? '1' : undefined, focus: focus ? '1' : undefined, quarantine: quarantine ? '1' : undefined }} page={page} pageSize={PAGE} total={total ?? rows.length} />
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
