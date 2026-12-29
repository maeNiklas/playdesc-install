import { ClayPeople } from '../../../../components/ClayPeople';
import Link from 'next/link';
import { ActivityList } from '../../../../components/ActivityList';
import { PrecontactBrief } from '../../../../components/PrecontactBrief';
import { SignalBody } from '../../../../components/SignalBody';
import { EnrichFromLinkedIn, LinkedInFinder } from '../../../../components/LinkedInFinder';
import { listIntegrations } from '@/lib/integrations';
import { blockMatcher, listBlocklist } from '@/lib/blocklist';
import { BlockedIcon } from '../../../../components/BlockedIcon';
import { ContactEmailField } from '../../../../components/ContactEmailField';
import { ContactLinkedInField } from '../../../../components/ContactLinkedInField';
import { notFound } from 'next/navigation';
import { createAdminClient } from '@/lib/supabase/admin';
import { getSourcingSettings } from '@/lib/signal-sourcing';
import { CompanyNotes, HyperfocusButton } from '../../../../components/Hyperfocus';
import type { CompanyNote } from '../focus-actions';
import { getTenantContext } from '@/lib/auth';
import { SOURCE_LABELS, STATUS_LABELS, TYPE_COLOR, TYPE_LABELS } from '@/lib/desk';
import { getEmailDefaults } from '@/lib/email-settings';
import { FIT_COLOR, FIT_LABEL, FitRing } from '../../../../components/FitRing';
import { AllabolagButton, CrmSyncButton, EvaluateFitButton } from '../FitButtons';
import { fmtTkr } from '@/lib/allabolag';
import { followCompany, setInSourcing } from '../sourcing-actions';
import { liftQuarantine, quarantineCompany } from '../actions';
import { ContactEmailPrefs } from '../../../../components/ContactEmailPrefs';
import { Sidebar } from '../../../../components/Sidebar';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export default async function CompanyPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const ctx = await getTenantContext(slug);
  const [{ data: c }, { data: events }, emailDefaults, integrations, { data: activities }, { data: notes }, sourcing] = await Promise.all([
    ctx.supabase.from('companies')
      .select('id, name, domain, country, description, industry, employees, owner_email, linkedin_url, crm_url, created_at, fit_score, fit_grade, fit_summary, fit_reasons, fit_sources, fit_evaluated_at, fit_evaluated_by, fit_disqualified, fit_disqualified_reason, fit_qualifiers_met, fit_revenue_bonus, org_number, revenue_tkr, profit_tkr, financial_year, financials_source_url, financials_at, revenue_icp_match, revenue_icp_note, is_reference, reference_note, in_sourcing, hyperfocus_at, hyperfocus_by, sourced_at, unfollowed_at, quarantined_at, quarantine_reason, quarantined_by, people_lookup_status, people_lookup_at, contacts(id, full_name, title, email, phone, linkedin_url, email_language, email_sequence_steps, email_lookup_status, email_lookup_at, linkedin_lookup_status, linkedin_lookup_at)')
      .eq('tenant_id', ctx.tenant.id).eq('id', id).maybeSingle(),
    ctx.supabase.from('events')
      .select('id, type, title, summary, details, subject, url, occurred_at, source, status, contact_id')
      .eq('tenant_id', ctx.tenant.id).eq('company_id', id).order('occurred_at', { ascending: false }).limit(500),
    getEmailDefaults(ctx.tenant.id),
    listIntegrations(ctx.tenant.id),
    ctx.supabase.from('activities').select('id, type, direction, subject, note, outcome, actor, occurred_at, source, contacts(full_name)')
      .eq('tenant_id', ctx.tenant.id).eq('company_id', id).order('occurred_at', { ascending: false }).limit(50),
    createAdminClient().from('company_notes').select('id, body, created_by, created_at, updated_at').eq('tenant_id', ctx.tenant.id).eq('company_id', id).order('created_at', { ascending: false }).limit(200),
    getSourcingSettings(ctx.tenant.id),
  ]);
  const linkedin = integrations.some((i) => i.provider === 'linkupapi');
  const clay = integrations.some((i) => i.provider === 'clay');
  const crmRow = integrations.find((i) => i.kind === 'crm');
  const hasAi = integrations.some((i) => i.kind === 'ai') || Boolean(process.env.ANTHROPIC_API_KEY);
  const blocklist = await listBlocklist(ctx.tenant.id);
  const blockedOf = blocklist.length ? blockMatcher(blocklist) : null;
  if (!c) notFound();
  const contacts = ((c as any).contacts ?? []) as { id: string; full_name: string; title: string | null; email: string | null; phone: string | null; linkedin_url: string | null; email_language: string | null; email_sequence_steps: number | null; email_lookup_status: string | null; email_lookup_at: string | null; linkedin_lookup_status: string | null; linkedin_lookup_at: string | null }[];
  const byContact = new Map(contacts.map((p) => [p.id, p]));
  const evs = (events ?? []) as any[];
  return (
    <div className="app">
      <Sidebar email={ctx.email} isPlatformAdmin={ctx.isPlatformAdmin} memberships={ctx.memberships} tenant={ctx.tenant} canManage={ctx.canManage} active="companies" />
      <div className="main">
        <div className="topbar"><div className="crumb"><span className="av" style={{ background: '#0f766e' }}>B</span><Link href={`/t/${slug}/companies`}>Companies</Link>&nbsp;·&nbsp;{c.name}</div></div>
        <div className="page"><div className="page-inner wide">
          {c.quarantined_at && (
            <div className="quar-banner" role="alert">
              <span className="quar-ico" aria-hidden="true">⛔</span>
              <div className="quar-text">
                <b>In quarantine – do not contact anyone at {c.name}</b>
                <div className="quar-reason">{c.quarantine_reason}</div>
                <div className="quar-meta">Since {new Date(c.quarantined_at).toLocaleDateString('en-GB', { timeZone: 'Europe/Stockholm', day: 'numeric', month: 'short', year: 'numeric' })}{c.quarantined_by ? ` · by ${c.quarantined_by}` : ''} · Emails, LinkedIn messages and call lists are blocked for everyone here.</div>
              </div>
              <form action={liftQuarantine.bind(null, slug, c.id)}><button className="btn">Lift quarantine</button></form>
            </div>
          )}
          <div className="card">
            <h2>{c.name}{c.hyperfocus_at && <span className="dir-tag focus" style={{ marginLeft: 8, verticalAlign: 'middle' }}>★ Hyperfocus</span>}{c.quarantined_at && <span className="dir-tag quar" style={{ marginLeft: 8, verticalAlign: 'middle' }} title={c.quarantine_reason ?? undefined}>⛔ Quarantine</span>}</h2>
            <dl className="fields">
              <dt>Domain</dt><dd>{c.domain ? <a href={`https://${c.domain}`} target="_blank" rel="noreferrer">{c.domain}</a> : '–'}</dd>
              <dt>Country</dt><dd>{c.country ?? '–'}</dd>
              <dt>Description</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{c.description ?? <span className="muted">–</span>}</dd>
              {c.industry && <><dt>Industry</dt><dd>{c.industry}</dd></>}
              {c.employees && <><dt>Employees</dt><dd>{c.employees}</dd></>}
              {c.owner_email && <><dt>Owner</dt><dd>{c.owner_email}</dd></>}
              {c.linkedin_url && <><dt>LinkedIn</dt><dd><a href={c.linkedin_url} target="_blank" rel="noreferrer">{c.linkedin_url}</a></dd></>}
              {c.crm_url && <><dt>CRM</dt><dd><a href={c.crm_url} target="_blank" rel="noreferrer">Open in CRM</a></dd></>}
              {c.org_number && <><dt>Org. number</dt><dd>{c.org_number}</dd></>}
              {c.revenue_tkr != null && <><dt>Revenue{c.financial_year ? ` ${c.financial_year}` : ''}</dt><dd>
                <b>{fmtTkr(c.revenue_tkr)}</b>
                {c.revenue_icp_match === true && <span className="qual-chip" style={{ marginLeft: 8 }} title={c.revenue_icp_note ?? undefined}>✓ Matches ICP{c.fit_revenue_bonus ? ` · +${c.fit_revenue_bonus} fit points` : ''}</span>}
                {c.revenue_icp_match === false && <span className="chip" style={{ marginLeft: 8 }} title={c.revenue_icp_note ?? undefined}>Outside ICP range</span>}
                {c.revenue_icp_note && <div className="muted" style={{ fontSize: 12 }}>{c.revenue_icp_note}</div>}
              </dd></>}
              {c.profit_tkr != null && <><dt>Profit after fin. items</dt><dd style={{ color: c.profit_tkr < 0 ? '#dc2626' : undefined }}>{fmtTkr(c.profit_tkr)}</dd></>}
              {c.financials_at && <><dt>Financials</dt><dd className="muted" style={{ fontSize: 12 }}>
                {c.org_number ? <>From {c.financials_source_url ? <a href={c.financials_source_url} target="_blank" rel="noreferrer">allabolag.se</a> : 'allabolag.se'}</> : 'Not found on allabolag.se'} · {new Date(c.financials_at).toLocaleDateString('en-GB', { timeZone: 'Europe/Stockholm', day: 'numeric', month: 'short', year: 'numeric' })}
              </dd></>}
            </dl>
            <div className="acts" style={{ alignItems: 'center' }}>
              <HyperfocusButton slug={slug} companyId={c.id} name={c.name} on={Boolean(c.hyperfocus_at)} />
              <span className="muted" style={{ fontSize: 12 }}>{!c.hyperfocus_at ? 'Watch this company more closely than others.'
                : <>{sourcing.enabled ? `Searched ${sourcing.focus_recheck_days === 1 ? 'every day' : `every ${sourcing.focus_recheck_days} days`}, before other companies.` : 'Signal Sourcing is turned off, so it is not searched automatically.'}{c.sourced_at ? ` Last searched ${new Date(c.sourced_at).toLocaleString('en-GB', { timeZone: 'Europe/Stockholm', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}.` : ''}{c.hyperfocus_by ? ` Added by ${c.hyperfocus_by}.` : ''}</>} <Link href={`/t/${slug}/companies?focus=1`}>All hyperfocus companies</Link></span>
            </div>
            <AllabolagButton slug={slug} companyId={c.id} done={Boolean(c.org_number)} enabled={hasAi} />
            {linkedin && <div><EnrichFromLinkedIn slug={slug} companyId={c.id} /></div>}
            {crmRow && <CrmSyncButton slug={slug} companyId={c.id} label={crmRow.provider === 'hubspot' ? 'HubSpot' : 'Attio'} />}
            {!c.quarantined_at && (
              <details className="quar-open">
                <summary className="btn">⛔ Put in quarantine</summary>
                <form action={quarantineCompany.bind(null, slug, c.id)} className="quar-form">
                  <label>Why should nobody at {c.name} be contacted?
                    <textarea name="reason" required rows={2} maxLength={500} placeholder="e.g. Ongoing procurement – we are not allowed to contact them until it is done" />
                  </label>
                  <div className="acts"><button className="btn-danger">Put in quarantine</button><span className="muted" style={{ fontSize: 12 }}>Blocks emails, LinkedIn messages and call lists for everyone at the company until you lift it.</span></div>
                </form>
              </details>
            )}
            {c.unfollowed_at ? (
            <form action={followCompany.bind(null, slug, c.id)} className="acts" style={{ alignItems: 'center' }}>
              <button className="btn">↺ Follow again</button>
              <span className="muted" style={{ fontSize: 12 }}>You stopped following this company {new Date(c.unfollowed_at).toLocaleDateString('en-GB', { timeZone: 'Europe/Stockholm', day: 'numeric', month: 'short', year: 'numeric' })} – it is not searched by Signal Sourcing. <Link href={`/t/${slug}/companies?unfollowed=1`}>Not followed</Link></span>
            </form>
            ) : c.hyperfocus_at ? null : (
            <form action={setInSourcing.bind(null, slug, c.id, !c.in_sourcing)} className="acts" style={{ alignItems: 'center' }}>
              <button className="btn">{c.in_sourcing ? '✓ In Signal Sourcing – remove' : '+ Add to Signal Sourcing'}</button>
              <span className="muted" style={{ fontSize: 12 }}>{c.in_sourcing ? 'This company is searched for new signals automatically.' : 'Search this company for new signals automatically.'} <Link href={`/t/${slug}/signal-sourcing`}>Settings</Link></span>
            </form>
            )}
          </div>

          <div className="card" id="notes">
            <h2>Notes ({notes?.length ?? 0})</h2>
            <CompanyNotes key={c.id} slug={slug} companyId={c.id} initial={(notes ?? []) as CompanyNote[]} />
          </div>

          <div className="card">
            <h2>Fit with {ctx.tenant.name}{c.is_reference && <span className="chip c-src" style={{ marginLeft: 8 }} title={c.reference_note ?? undefined}>★ Reference customer</span>}</h2>
            {c.fit_disqualified && <div className="notice err"><b>Disqualified:</b> {c.fit_disqualified_reason}</div>}
            {((c.fit_qualifiers_met as string[] | null) ?? []).length > 0 && (
              <div className="qual-list"><span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>Qualification criteria met:</span>
                {(c.fit_qualifiers_met as string[]).map((q, i) => <span key={i} className="qual-chip">✓ {q}</span>)}
              </div>
            )}
            <div className="fit-head" style={{ ['--fit' as string]: c.fit_grade ? FIT_COLOR[c.fit_grade] : 'var(--line)' }}>
              <FitRing grade={c.fit_grade} score={c.fit_score} size={96} showGrade={false} />
              <div>
                {c.fit_grade
                  ? <><div className="fit-title"><span className="fit-grade" style={{ background: FIT_COLOR[c.fit_grade] }}>{c.fit_grade}</span>{FIT_LABEL[c.fit_grade]} · {c.fit_score}% match with your ICP</div><p style={{ margin: '4px 0 0' }}>{c.fit_summary}</p></>
                  : <p className="muted" style={{ margin: 0 }}>Not evaluated yet. The AI researches the company on the web and grades it against your Context (what you do and who you sell to).</p>}
              </div>
            </div>
            {c.fit_grade ? (
              <>
                <div className="row2">
                  <div><div className="muted" style={{ fontSize: 12, fontWeight: 600 }}>Why it fits</div><ul style={{ margin: '4px 0', paddingLeft: 18 }}>{((c.fit_reasons as any)?.for ?? []).map((r: string, i: number) => <li key={i}>{r}</li>)}</ul></div>
                  <div><div className="muted" style={{ fontSize: 12, fontWeight: 600 }}>Gaps / risks</div><ul style={{ margin: '4px 0', paddingLeft: 18 }}>{((c.fit_reasons as any)?.against ?? []).map((r: string, i: number) => <li key={i}>{r}</li>)}</ul></div>
                </div>
                {((c.fit_sources as any[]) ?? []).length > 0 && (
                  <details style={{ fontSize: 13 }}><summary>Sources ({(c.fit_sources as any[]).length})</summary>
                    <ol style={{ margin: '4px 0', paddingLeft: 20 }}>{(c.fit_sources as any[]).map((s) => <li key={s.url}><a href={s.url} target="_blank" rel="noreferrer">{s.title || s.url}</a></li>)}</ol>
                  </details>
                )}
                <p className="muted" style={{ margin: 0, fontSize: 12 }}>Evaluated {new Date(c.fit_evaluated_at).toLocaleString('en-GB', { timeZone: 'Europe/Stockholm' })}{c.fit_evaluated_by ? ` by ${c.fit_evaluated_by}` : ''} · The grade also weights this company in Opportunity Desk.</p>
              </>
            ) : null}
            <EvaluateFitButton slug={slug} companyId={c.id} done={Boolean(c.fit_grade)} />
          </div>

          <PrecontactBrief slug={slug} companyId={c.id} companyName={c.name} />

          <div className="card">
            <h2>Signals ({evs.length})</h2>
            {evs.length === 0 ? <p className="muted" style={{ margin: 0 }}>No signals logged for this company yet.</p> : (
              <table className="plain">
                <thead><tr><th>Date</th><th>Type</th><th>Signal</th><th>Person</th><th>Source</th><th>Status</th></tr></thead>
                <tbody>
                  {evs.map((e) => (
                    <tr key={e.id}>
                      <td className="muted" style={{ whiteSpace: 'nowrap' }}>{e.occurred_at.slice(0, 10)}</td>
                      <td><span className="chip" style={{ background: TYPE_COLOR[e.type] ?? '#94a3b8', color: '#fff' }}>{TYPE_LABELS[e.type as keyof typeof TYPE_LABELS] ?? e.type}</span></td>
                      <td style={{ minWidth: 280 }}><b>{e.url ? <a href={e.url} target="_blank" rel="noreferrer">{e.title}</a> : e.title}</b>{e.subject === 'contact' && <span className="inc-about contact" style={{ marginLeft: 6 }}>Person</span>}<SignalBody summary={e.summary} details={e.details as any} collapsed={120} /></td>
                      <td>{e.contact_id && byContact.get(e.contact_id)?.full_name || <span className="muted">–</span>}</td>
                      <td className="muted">{SOURCE_LABELS[e.source] ?? e.source}</td>
                      <td className="muted">{STATUS_LABELS[e.status] ?? 'Active'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {(activities?.length ?? 0) > 0 && (
            <div className="card">
              <h2>Activity from your systems ({activities!.length})</h2>
              <ActivityList items={(activities ?? []).map((a: any) => ({ ...a, contact_name: a.contacts?.full_name ?? null }))} limit={4} />
            </div>
          )}

          <div className="card">
            <h2>Contacts ({contacts.length})</h2>
            {linkedin && <LinkedInFinder slug={slug} companyId={c.id} />}
            <ClayPeople slug={slug} companyId={c.id} clay={clay} status={(c as any).people_lookup_status} at={(c as any).people_lookup_at} hasPeople={contacts.length > 0} />
            {contacts.length === 0 ? <p className="muted" style={{ margin: 0 }}>No contacts yet.</p> : (
              <table className="plain">
                <thead><tr><th>Name</th><th>LinkedIn</th><th>Email</th><th>Mobile</th><th>Signals for this person</th><th>Email settings</th></tr></thead>
                <tbody>
                  {contacts.map((p) => {
                    const mine = evs.filter((e) => e.contact_id === p.id);
                    return (
                      <tr key={p.id}>
                        <td><b>{p.full_name}</b><BlockedIcon reason={blockedOf?.(p, c.name, c.id)} />{p.title && <div className="muted">{p.title}</div>}</td>
                        <td><ContactLinkedInField slug={slug} contactId={p.id} url={p.linkedin_url} clay={clay} lookupStatus={p.linkedin_lookup_status} lookupAt={p.linkedin_lookup_at} /></td>
                        <td><ContactEmailField slug={slug} contactId={p.id} email={p.email} clay={clay} lookupStatus={p.email_lookup_status} lookupAt={p.email_lookup_at} /></td>
                        <td>{p.phone ? <a href={`tel:${p.phone.replace(/\s/g, '')}`}>{p.phone}</a> : <span className="muted">–</span>}</td>
                        <td>{mine.length ? mine.map((e) => <div key={e.id}><b>{e.title}</b>{e.summary ? <span className="muted"> – {e.summary}</span> : null}</div>) : <span className="muted">–</span>}</td>
                        <td><ContactEmailPrefs slug={slug} contactId={p.id} language={p.email_language} steps={p.email_sequence_steps} defaults={emailDefaults} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div></div>
      </div>
    </div>
  );
}
