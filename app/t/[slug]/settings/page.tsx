import { headers } from 'next/headers';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTenantContext } from '@/lib/auth';
import { siteOrigin } from '@/lib/env';
import { listIntegrations } from '@/lib/integrations';
import { getMcpToken } from '@/lib/mcp/tokens';
import { createAdminClient } from '@/lib/supabase/admin';
import { Sidebar } from '../../../components/Sidebar';
import { CopyField } from './CopyField';
import { Integrations, type IntegrationView } from './Integrations';
import { DoNotContact } from './DoNotContact';
import { listBlocklist } from '@/lib/blocklist';
import { getEmailDefaults, getEmailInstructions } from '@/lib/email-settings';
import { getIcpSettings } from '@/lib/icp';
import { AddInstructionForm, EmailDefaultsForm } from './EmailDefaultsForm';
import { getSignalSensitivity } from '@/lib/icp';
import { DisqualifiersForm, QualifiersForm, ReferenceCompanies, SensitivitySlider } from './IcpSettings';
import { InviteForm } from './InviteForm';
import { WebhookForm } from './WebhookForm';
import { ApiKeyForm } from './ApiKeyForm';
import { listApiKeys } from '@/lib/api-keys';
import { DeleteSignalsForm } from './DeleteSignalsForm';
import { listWebhooks } from '@/lib/webhooks';
import { TYPE_LABELS } from '@/lib/scoring';
import { PasswordForm } from './PasswordForm';
import { SendingRules } from './SendingRules';
import { DaysOff } from './DaysOff';
import { swedishDate } from '@/lib/work-hours';
import { getSendingSettings } from '@/lib/sending-settings';
import { getLinkedInSettings } from '@/lib/linkedin-queue';
import { ChannelsCard, MappingCard, MatchingCard, type ChannelStat, type HookForMapping } from './IntakeSettings';
import { applyMapping, getIntake, listPaths, parseMapping } from '@/lib/intake';
import { fromClay } from '@/lib/normalize';
import { tenantJobHealth, tenantJobLog } from '@/lib/cron-runs';
import { countHidden, getCallListLink, listCallLists } from '@/lib/call-list';
import { createCallList, createNamedCallList, deleteNamedCallList, restoreCallList, revokeCallList } from './actions';
import { createMcpLink, removeEmailInstruction, removeMember, removeWebhook, revokeApiKeyAction, revokeMcpLink, rotateKey, rotateWebhookUrl, setWebhookActive, updateRole } from './actions';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const GUIDE_CSS = `.mcp-guides{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:12px}
.mcp-guides>div{border:1px solid var(--line);border-radius:10px;padding:12px 14px}
.mcp-guides h3{margin:0 0 6px;font-size:14px}
.mcp-guides ol{margin:0;padding-left:18px;display:grid;gap:4px;font-size:13px}
.mcp-guides p{font-size:12px;margin:8px 0 0}`;

export default async function SettingsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { slug } = await params;
  const { tab: t } = await searchParams;
  const tab = t === 'users' || t === 'api' || t === 'mcp' || t === 'emails' || t === 'icp' || t === 'webhooks' || t === 'data' || t === 'system' || t === 'intake' || t === 'blocklist' || t === 'calllist' || t === 'health' || t === 'sending' ? t : 'integrations';
  const ctx = await getTenantContext(slug);
  if (!ctx.canManage) notFound();
  const [{ data: members }, { data: keyRow }, integrations, mcp, emailDefaults, instructions, icp, { data: topFit }, sensitivity] = await Promise.all([
    ctx.supabase.from('memberships').select('id, email, full_name, role, created_at').eq('tenant_id', ctx.tenant.id).order('created_at'),
    createAdminClient().from('tenants').select('ingest_key').eq('id', ctx.tenant.id).single(),
    listIntegrations(ctx.tenant.id),
    getMcpToken(ctx.tenant.id, ctx.email),
    getEmailDefaults(ctx.tenant.id),
    getEmailInstructions(ctx.tenant.id, { all: true }),
    getIcpSettings(ctx.tenant.id),
    createAdminClient().from('companies').select('id, name, domain, fit_score, fit_grade, fit_summary').eq('tenant_id', ctx.tenant.id)
      .eq('is_reference', false).eq('fit_disqualified', false).not('fit_score', 'is', null).order('fit_score', { ascending: false }).limit(15),
    getSignalSensitivity(ctx.tenant.id),
  ]);
  const webhooks = tab === 'webhooks' || tab === 'intake' ? await listWebhooks(ctx.tenant.id) : [];
  const intakeData = tab === 'intake' ? await loadIntake(ctx.tenant.id, slug, webhooks) : null;
  const apiKeys = tab === 'system' ? await listApiKeys(ctx.tenant.id) : [];
  const callList = tab === 'calllist' ? await getCallListLink(ctx.tenant.id) : null;
  const hiddenCount = tab === 'calllist' ? await countHidden(ctx.tenant.id) : 0;
  const namedLists = tab === 'calllist' ? await listCallLists(ctx.tenant.id) : [];
  const health = tab === 'health' ? await tenantJobHealth(ctx.tenant.id, integrations as any) : [];
  const jobLog = tab === 'health' ? await tenantJobLog(ctx.tenant.id) : [];
  const keptTexts = tab === 'health' ? await createAdminClient().from('scheduled_emails').select('id', { count: 'exact', head: true }).eq('tenant_id', ctx.tenant.id).eq('status', 'sent').neq('body', '') : null;
  const sendingRules = tab === 'sending' ? await Promise.all([getSendingSettings(ctx.tenant.id), getLinkedInSettings(ctx.tenant.id)]) : null;
  const blocklist = tab === 'blocklist' ? await listBlocklist(ctx.tenant.id, { quarantine: false }) : [];
  const signalCount = tab === 'data' ? (await createAdminClient().from('events').select('id', { count: 'exact', head: true }).eq('tenant_id', ctx.tenant.id)).count ?? 0 : 0;
  const { data: refGrades } = icp.references.length
    ? await createAdminClient().from('companies').select('id, fit_grade').in('id', icp.references.map((r) => r.id))
    : { data: [] as { id: string; fit_grade: string | null }[] };
  const gradeOf = new Map((refGrades ?? []).map((r) => [r.id, r.fit_grade]));
  const h = await headers();
  const origin = siteOrigin(`https://${h.get('host')}`);
  const supers = (members ?? []).filter((m) => m.role === 'superadmin').length;
  const personIds = [...new Set(instructions.map((i) => i.contact_id).filter(Boolean))] as string[];
  const { data: people } = personIds.length
    ? await createAdminClient().from('contacts').select('id, full_name').eq('tenant_id', ctx.tenant.id).in('id', personIds)
    : { data: [] as { id: string; full_name: string }[] };
  const contactNames = new Map((people ?? []).map((p) => [p.id, p.full_name]));

  return (
    <div className="app">
      <Sidebar email={ctx.email} isPlatformAdmin={ctx.isPlatformAdmin} memberships={ctx.memberships} tenant={ctx.tenant} canManage active="settings" />
      <div className="main">
        <div className="topbar"><div className="crumb"><span className="av" style={{ background: '#6b7280' }}>⚙</span>{ctx.tenant.name} · Settings</div></div>
        <div className="page set-page"><div className="set-layout">
          <nav className="set-nav" aria-label="Settings">
            {SETTINGS_NAV(members?.length ?? 0).map((g) => (
              <div key={g.label} className="set-group">
                <div className="set-label">{g.label}</div>
                {g.items.map(([k, l, d]) => (
                  <Link key={k} href={`/t/${slug}/settings${k === 'integrations' ? '' : `?tab=${k}`}`} aria-current={tab === k ? 'page' : undefined}>
                    <span>{l}</span><small>{d}</small>
                  </Link>
                ))}
              </div>
            ))}
          </nav>
          <div className="page-inner wide set-body">
          {tab === 'integrations' && <Integrations slug={slug} rows={integrations as unknown as IntegrationView[]} />}
          {tab === 'icp' && <div className="card">
            <h2>Signal sensitivity</h2>
            <p className="muted" style={{ margin: 0 }}>
              How strong a signal must be to count. Strength combines the signal type (e.g. funding or a new CFO weighs more than general news),
              how well the signal matches “What to listen for” (strong / medium / weak, set by the agent that logs it) and the company’s ICP fit.
              Weaker signals are hidden from Opportunity Desk (with a “Show all” option), and Claude/ChatGPT are told how strict to be when logging and reporting signals.
            </p>
            <SensitivitySlider slug={slug} value={sensitivity} />
          </div>}
          {tab === 'icp' && <div className="card">
            <h2>Qualification criteria</h2>
            <p className="muted" style={{ margin: 0 }}>
              Signs of an especially strong fit. Each criterion a company meets raises its fit score, and a company meeting several of them scores 80% or higher.
              The company page shows which criteria were met, and Source favours companies that meet them. Write one criterion per line.
            </p>
            {icp.qualifiers_updated_at && <p className="muted" style={{ margin: 0, fontSize: 12 }}>Last updated {new Date(icp.qualifiers_updated_at).toLocaleString('en-GB', { timeZone: 'Europe/Stockholm' })}{icp.qualifiers_updated_by ? ` by ${icp.qualifiers_updated_by}` : ''}</p>}
            <QualifiersForm slug={slug} value={icp.qualifiers} />
          </div>}
          {tab === 'icp' && <div className="card">
            <h2>Disqualification criteria</h2>
            <p className="muted" style={{ margin: 0 }}>
              Companies that meet any of these are never a fit. When the AI evaluates fit it marks them as disqualified (grade D, max 20%) with the reason,
              and Source leaves them out of search results. Write one criterion per line.
            </p>
            {icp.updated_at && <p className="muted" style={{ margin: 0, fontSize: 12 }}>Last updated {new Date(icp.updated_at).toLocaleString('en-GB', { timeZone: 'Europe/Stockholm' })}{icp.updated_by ? ` by ${icp.updated_by}` : ''}</p>}
            <DisqualifiersForm slug={slug} value={icp.disqualifiers} />
          </div>}
          {tab === 'icp' && <div className="card">
            <h2>Reference companies ({icp.references.length})</h2>
            <p className="muted" style={{ margin: 0 }}>
              Point out companies that are a really good fit – ideally real customers. The AI uses them as examples of your ideal customer when it grades
              other companies and when Source looks for similar companies, so the results get better the more good references you add. A short note on why
              each one is a great customer helps the most.
            </p>
            <ReferenceCompanies slug={slug} refs={icp.references.map((r) => ({ id: r.id, name: r.name, domain: r.domain, reference_note: r.reference_note, fit_score: r.fit_score, fit_grade: gradeOf.get(r.id) ?? null }))}
              candidates={(topFit ?? []) as any} />
          </div>}
          {tab === 'emails' && <div className="card">
            <h2>Email defaults</h2>
            <p className="muted" style={{ margin: 0 }}>
              Language and number of emails used when the AI drafts outreach for {ctx.tenant.name}. You can override both for an individual person
              on the company page, on Contacts, or when drafting in Opportunity Desk.
            </p>
            <EmailDefaultsForm slug={slug} defaults={emailDefaults} />
          </div>}
          {tab === 'emails' && <div className="card">
            <h2>Writing instructions ({instructions.length})</h2>
            <p className="muted" style={{ margin: 0 }}>
              Feedback saved when someone uses “What should change?” on a draft. The AI follows these every time it writes, so the emails keep getting better.
              Instructions marked with a person only apply to that person.
            </p>
            {instructions.length > 0 && (
              <table className="plain">
                <thead><tr><th>Instruction</th><th>Applies to</th><th>Added</th><th></th></tr></thead>
                <tbody>
                  {instructions.slice().reverse().map((i) => (
                    <tr key={i.id}>
                      <td>{i.instruction}</td>
                      <td className="muted">{i.contact_id ? (contactNames.get(i.contact_id) ?? 'One person') : 'All emails'}</td>
                      <td className="muted" style={{ whiteSpace: 'nowrap' }}>{new Date(i.created_at).toLocaleDateString('en-GB', { timeZone: 'Europe/Stockholm' })}{i.created_by ? ` · ${i.created_by}` : ''}</td>
                      <td><form action={removeEmailInstruction.bind(null, slug)}><input type="hidden" name="id" value={i.id} /><button className="btn">Remove</button></form></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <AddInstructionForm slug={slug} />
          </div>}
          {tab === 'health' && <div className="card">
            <h2>System health</h2>
            <p className="muted" style={{ margin: '0 0 10px' }}>Scheduled jobs for {ctx.tenant.name}: what they did here and any errors. Errors are also emailed to the platform administrators (at most once per 6 hours per job).</p>
            <div className="preview">
              <table className="plain">
                <thead><tr><th>Job</th><th>Status</th><th>Last run</th><th>Last activity here</th><th>Problems (24 h)</th><th>Latest problem</th></tr></thead>
                <tbody>
                  {health.map((h) => {
                    const color = h.status === 'idle' ? 'var(--muted)' : h.status === 'error' || h.status === 'not running' ? 'var(--hot)' : h.status === 'warning' ? 'var(--warm)' : 'var(--ok)';
                    const label = h.status === 'idle' ? 'not used' : h.status;
                    const problem = h.schedulerCrashed ?? h.lastProblem?.error ?? null;
                    return (
                      <tr key={h.job}>
                        <td><b>{h.label}</b></td>
                        <td><span style={{ color, fontWeight: 600 }}>● {label}</span></td>
                        <td className="muted">{agoText(h.schedulerLast)}</td>
                        <td className="muted">{h.lastActivity ? <>{agoText(h.lastActivity.started_at)}<div style={{ fontSize: 12 }}>{countsText(h.lastActivity.summary)}</div></> : '–'}</td>
                        <td className="num">{h.used ? h.problems24h : '–'}</td>
                        <td className="muted" style={{ maxWidth: 380, whiteSpace: 'pre-wrap', fontSize: 12 }}>{problem ? String(problem).slice(0, 400) : '–'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="muted" style={{ margin: '8px 0 0', fontSize: 12 }}>“Not running” = the job has not run within its interval. Emails are only sent weekdays 08:30–17:00 Swedish time.</p>
          </div>}
          {tab === 'health' && <div className="card">
            <h2>Email texts</h2>
            <p className="muted" style={{ margin: 0 }}>The text of a scheduled email is deleted from playdesc when it has been sent. Sent emails with their text still stored: {keptTexts?.error || keptTexts?.count == null ? <b className="err-text">could not be checked</b> : <b className={keptTexts.count ? 'err-text' : undefined}>{keptTexts.count}</b>}</p>
          </div>}
          {tab === 'health' && <div className="card">
            <h2>Job log</h2>
            <p className="muted" style={{ margin: '0 0 10px' }}>Each run that did something for {ctx.tenant.name} – last 30 days.</p>
            {jobLog.length === 0 ? <p className="muted" style={{ margin: 0 }}>No job activity yet.</p> : (
              <div className="preview">
                <table className="plain">
                  <thead><tr><th>Time</th><th>Job</th><th>Status</th><th>Result</th><th>Details</th></tr></thead>
                  <tbody>
                    {jobLog.map((r) => (
                      <tr key={r.id}>
                        <td className="muted" style={{ whiteSpace: 'nowrap' }}>{new Date(r.started_at).toLocaleString('sv-SE', { timeZone: 'Europe/Stockholm' }).slice(0, 16)}</td>
                        <td>{JOB_LABELS[r.job] ?? r.job}</td>
                        <td><span style={{ color: r.status === 'error' ? 'var(--hot)' : r.status === 'warning' ? 'var(--warm)' : 'var(--ok)', fontWeight: 600 }}>● {r.status}</span></td>
                        <td className="muted" style={{ fontSize: 12 }}>{countsText(r.summary) || '–'}</td>
                        <td className="muted" style={{ maxWidth: 420, whiteSpace: 'pre-wrap', fontSize: 12 }}>{r.error ? String(r.error).slice(0, 500) : '–'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>}
          {tab === 'sending' && sendingRules && <SendingRules slug={slug} canManage={!!ctx.canManage} v={{
            paused: sendingRules[0].paused,
            email: sendingRules[0].email,
            queue: sendingRules[0].queue,
            li: {
              days: sendingRules[1].days?.length ? sendingRules[1].days : sendingRules[1].weekdays_only ? [1, 2, 3, 4, 5] : [0, 1, 2, 3, 4, 5, 6],
              start: sendingRules[1].window_start, end: sendingRules[1].window_end, dailyLimit: sendingRules[1].daily_limit,
              minGap: sendingRules[1].min_gap, maxGap: sendingRules[1].max_gap, followupsInWindow: sendingRules[1].followups_in_window, queuePaused: sendingRules[1].paused,
            },
          }}><DaysOff slug={slug} canManage={!!ctx.canManage} holidays={sendingRules[0].daysOff.holidays} custom={sendingRules[0].daysOff.custom} today={swedishDate()} /></SendingRules>}
          {tab === 'blocklist' && <DoNotContact slug={slug} entries={blocklist} />}
          {tab === 'calllist' && <div className="card">
            <h2>Call list</h2>
            <p className="muted" style={{ margin: 0 }}>
              A public page – no login needed – with the companies most worth calling right now, ranked by ICP fit and how hot they are from signals.
              For each company: domain, the best person to call, an observation for the caller, phone, email and LinkedIn. It can be downloaded as CSV or opened in Google Sheets.
              Callers can remove companies and people from the list (the data stays in playdesc) and fetch mobile numbers from Clay. Anyone with the link can see and edit the list, so share it only with your callers.
            </p>
            {callList ? (
              <>
                <dl className="fields">
                  <dt>Link</dt><dd><CopyField value={`${origin}/call-list/${callList.token}`} /></dd>
                  <dt>Open</dt><dd><a href={`/call-list/${callList.token}`} target="_blank" rel="noopener noreferrer">Open the call list ↗</a></dd>
                  <dt>Removed</dt><dd>{hiddenCount ? <>{hiddenCount} {hiddenCount === 1 ? 'company/person' : 'companies/people'} removed from the list {ctx.canManage && <form action={restoreCallList.bind(null, slug)} style={{ display: 'inline' }}><button className="btn" style={{ marginLeft: 8 }}>Restore all</button></form>}</> : <span className="muted">None</span>}</dd>
                </dl>
                {ctx.canManage && <div className="acts">
                  <form action={createCallList.bind(null, slug)}><button className="btn">Create new link (the old one stops working)</button></form>
                  <form action={revokeCallList.bind(null, slug)}><button className="btn danger-btn">Turn off link</button></form>
                </div>}
          {tab === 'calllist' && <div className="card">
            <h2>Lists per caller</h2>
            <p className="muted" style={{ margin: 0 }}>
              Send companies from the main call list to a caller’s own list (e.g. “Maja”) – tick the companies on the main list and choose “Send”.
              Sent companies disappear from the main list, so you always know what has been handed out. Each list has its own link to share with the caller.
            </p>
            {namedLists.length > 0 && (
              <table className="plain">
                <thead><tr><th>List</th><th>Companies</th><th>Link</th><th /></tr></thead>
                <tbody>
                  {namedLists.map((l) => (
                    <tr key={l.id}>
                      <td><b>{l.name}</b><div className="muted" style={{ fontSize: 12 }}>Created {new Date(l.created_at).toLocaleDateString('sv-SE')}</div></td>
                      <td>{l.count}</td>
                      <td style={{ minWidth: 260 }}><CopyField value={`${origin}/call-list/${l.token}`} /> <a href={`/call-list/${l.token}`} target="_blank" rel="noopener noreferrer">Open ↗</a></td>
                      <td>{ctx.canManage && <form action={deleteNamedCallList.bind(null, slug, l.id)}><button className="btn danger-btn" title="The companies go back to the main list">Delete list</button></form>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {ctx.canManage && <form action={createNamedCallList.bind(null, slug)} className="acts" style={{ alignItems: 'center' }}>
              <input name="name" placeholder="Caller’s name, e.g. Maja" required maxLength={80} style={{ maxWidth: 260 }} />
              <button className="btn">Create list</button>
            </form>}
          </div>}
              </>
            ) : ctx.canManage
              ? <form action={createCallList.bind(null, slug)}><button className="btn-primary">Create call list link</button></form>
              : <p className="muted">An admin can create the link.</p>}
          </div>}
          {tab === 'users' && <div className="card">
            <h2>Users ({members?.length ?? 0})</h2>
            <p className="muted" style={{ margin: 0 }}>Superadmins can invite and remove users. Users see and work in Opportunity Desk. No one can see other customers’ data.</p>
            <div className="preview">
              <table className="plain">
                <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Password</th><th>Added</th><th></th></tr></thead>
                <tbody>
                  {(members ?? []).map((m) => {
                    const lastSuper = m.role === 'superadmin' && supers <= 1;
                    return (
                      <tr key={m.id}>
                        <td>{m.full_name || <span className="muted">–</span>}</td>
                        <td>{m.email}{m.email === ctx.email && <span className="chip c-src" style={{ marginLeft: 6 }}>you</span>}</td>
                        <td>
                          <form action={updateRole.bind(null, slug)} className="inline">
                            <input type="hidden" name="id" value={m.id} />
                            <select name="role" defaultValue={m.role} disabled={lastSuper} aria-label={`Role for ${m.email}`}>
                              <option value="user">User</option><option value="superadmin">Superadmin</option>
                            </select>
                            {!lastSuper && <button className="btn">Save</button>}
                          </form>
                        </td>
                        <td><PasswordForm slug={slug} id={m.id} email={m.email} /></td>
                        <td className="muted">{new Date(m.created_at).toLocaleDateString('en-GB', { timeZone: 'Europe/Stockholm' })}</td>
                        <td>
                          {!lastSuper && (
                            <form action={removeMember.bind(null, slug)}>
                              <input type="hidden" name="id" value={m.id} />
                              <button className="btn">Remove</button>
                            </form>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <h2 style={{ marginTop: 6 }}>Add user</h2>
            <InviteForm slug={slug} />
          </div>}

          {tab === 'system' && <div className="card">
            <h2>Connect your own system</h2>
            <p className="muted" style={{ margin: 0 }}>
              Your IT department can send <b>companies, contacts, signals and activities</b> (emails, calls, meetings …) from your own systems to {ctx.tenant.name} in playdesc through a REST API.
              Create one API key per system – records are matched on that system's own ids, so they are never duplicated.
            </p>
            <dl className="fields">
              <dt>API base URL</dt><dd><CopyField value={`${origin}/api/v1`} /></dd>
              <dt>Documentation</dt><dd><a href={`${origin}/api/v1/docs`} target="_blank" rel="noreferrer">{origin}/api/v1/docs</a> <span className="muted">– public link without keys, send it to IT</span></dd>
            </dl>
            <ApiKeyForm slug={slug} />
          </div>}
          {tab === 'system' && <div className="card">
            <h2>API keys ({apiKeys.filter((k) => !k.revoked_at).length} active)</h2>
            {apiKeys.length === 0 ? <p className="muted" style={{ margin: 0 }}>No keys yet.</p> : (
              <table className="plain">
                <thead><tr><th>System</th><th>Key</th><th>Source id</th><th>Usage</th><th>Created</th><th></th></tr></thead>
                <tbody>
                  {apiKeys.map((k) => (
                    <tr key={k.id} style={k.revoked_at ? { opacity: 0.5 } : undefined}>
                      <td><b>{k.name}</b></td>
                      <td><code>{k.key_prefix}…</code></td>
                      <td><code>{k.source}</code></td>
                      <td className="muted">{k.last_used_at ? `${k.use_count} calls · last ${new Date(k.last_used_at).toLocaleString('en-GB', { timeZone: 'Europe/Stockholm' })}` : 'Not used yet'}</td>
                      <td className="muted">{new Date(k.created_at).toLocaleDateString('en-GB', { timeZone: 'Europe/Stockholm' })} · {k.created_by}</td>
                      <td>{k.revoked_at ? <span className="muted">Revoked</span> : (
                        <form action={revokeApiKeyAction.bind(null, slug, k.id)}><button className="btn danger-btn">Revoke</button></form>
                      )}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>}
          {tab === 'intake' && intakeData && <>
            <div className="card">
              <h2>How signals come in</h2>
              <p className="muted" style={{ margin: 0 }}>
                Choose which ways {ctx.tenant.name} receives signals. Every signal says which company it concerns – and, if it is about a specific person, which person – plus the date of the signal and information about it.
                Signals for the same company or person are gathered on the record that already exists. Everything received is shown under <Link href={`/t/${slug}/incoming`}>Incoming signals</Link>, where you can correct it.
              </p>
              <ChannelsCard slug={slug} settings={intakeData.settings} stats={intakeData.stats} />
            </div>
            <div className="card">
              <h2>What each signal contains</h2>
              <dl className="intake-spec">
                <dt>About</dt><dd>The company, or a person at the company. Send <code>signal_about</code>: <code>company</code> or <code>contact</code>. A person-only signal may leave out the company if the person’s email or LinkedIn URL is known – the company is then taken from the person (or the email domain).</dd>
                <dt>Company</dt><dd><code>company_domain</code> and/or <code>company_name</code></dd>
                <dt>Person</dt><dd><code>contact_email</code>, <code>contact_linkedin</code>, <code>contact_name</code>, <code>contact_title</code></dd>
                <dt>Date</dt><dd><code>signal_date</code> (e.g. 2026-12-07). Without a date, the time it was received is used.</dd>
                <dt>Information</dt><dd><code>signal_title</code>, <code>signal_type</code>, <code>signal_url</code>, <code>signal_summary</code> (text – line breaks, “- ” bullets, **bold** and links are formatted) and <code>details</code> (any JSON object or list, shown as neat fields – good for long or structured data).</dd>
              </dl>
              <p className="muted" style={{ margin: 0, fontSize: 13 }}>The API (<code>POST /api/v1/signals</code>) uses <code>about</code>, <code>company</code>, <code>contact</code>, <code>date</code>, <code>title</code>, <code>summary</code> and <code>details</code>; MCP’s <code>add_signal</code> has the same options. Webhooks can use any field names – map them below.</p>
            </div>
            <div className="card">
              <h2>Map webhook fields</h2>
              <p className="muted" style={{ margin: 0 }}>If a source (Clay, Zapier, Make, your own system) sends its own field names, tell playdesc which field is which. Pick from the fields in the latest call or type a path like <code>person.email</code>.</p>
              <MappingCard slug={slug} hooks={intakeData.hooks} />
            </div>
            <div className="card">
              <h2>Matching companies and people</h2>
              <p className="muted" style={{ margin: 0 }}>When a signal arrives, playdesc looks for the company and person in this order. If nothing matches, a new record is created.</p>
              <MatchingCard slug={slug} settings={intakeData.settings} />
            </div>
          </>}
          {tab === 'data' && <div className="card">
            <h2>Delete all signals</h2>
            <p className="muted" style={{ margin: 0 }}>
              Permanently deletes all {signalCount} signals for {ctx.tenant.name} – active, snoozed and handled. Companies, contacts, ICP fit grades, emails and settings are kept.
              This cannot be undone.
            </p>
            <DeleteSignalsForm slug={slug} tenantName={ctx.tenant.name} count={signalCount} />
          </div>}
          {tab === 'webhooks' && <div className="card">
            <h2>Webhook URLs</h2>
            <p className="muted" style={{ margin: 0 }}>
              Each URL receives signals for {ctx.tenant.name} only. Create one per source or purpose (e.g. Clay funding table, Zapier, your website) so you can see what each one delivers,
              switch it off or replace its URL without affecting the others. The URL itself is the key – treat it like a password.
            </p>
            <WebhookForm slug={slug} />
          </div>}
          {tab === 'webhooks' && <div className="card">
            <h2>Your webhooks ({webhooks.length})</h2>
            {webhooks.length === 0 ? <p className="muted" style={{ margin: 0 }}>No webhook URLs yet – create one above.</p> : (
              <div className="hooks">
                {webhooks.map((w) => (
                  <div key={w.id} className={`hook${w.active ? '' : ' off'}`}>
                    <div className="hook-top">
                      <div>
                        <b>{w.name}</b>{' '}
                        <span className="chip" style={w.active ? { background: '#dcfce7', color: '#166534' } : { background: 'var(--hover)', color: 'var(--muted)' }}>{w.active ? 'Active' : 'Off'}</span>
                        {w.default_type && <span className="chip c-src">Type: {TYPE_LABELS[w.default_type as keyof typeof TYPE_LABELS] ?? w.default_type}</span>}
                        {w.default_relevance && <span className="chip c-src">Relevance: {w.default_relevance}</span>}
                        {w.description && <div className="muted" style={{ fontSize: 13 }}>{w.description}</div>}
                      </div>
                      <div className="acts">
                        <form action={setWebhookActive.bind(null, slug, w.id, !w.active)}><button className="btn">{w.active ? 'Turn off' : 'Turn on'}</button></form>
                        <form action={rotateWebhookUrl.bind(null, slug, w.id)}><button className="btn" title="The old URL stops working">New URL</button></form>
                        <form action={removeWebhook.bind(null, slug, w.id)}><button className="btn danger-btn">Delete</button></form>
                      </div>
                    </div>
                    <CopyField value={`${origin}/api/hooks/${w.token}`} secret />
                    <div className="muted" style={{ fontSize: 12 }}>
                      {w.last_used_at ? <>Last call {new Date(w.last_used_at).toLocaleString('en-GB', { timeZone: 'Europe/Stockholm' })} · {w.use_count} call{w.use_count === 1 ? '' : 's'} · {w.signal_count} signal{w.signal_count === 1 ? '' : 's'} created</> : 'Not used yet'}
                      {' · '}created by {w.created_by ?? '–'}
                      {w.last_status === 'error' && w.last_error && <div style={{ color: 'var(--hot)' }}>Last error: {w.last_error}</div>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>}
          {tab === 'webhooks' && <div className="card">
            <h2>How to send signals</h2>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>
              <b>POST</b> JSON to the URL – no headers or API key needed. Send one signal, a list, or <code>{'{ "signals": [...] }'}</code> (max 200 per call). A <b>GET</b> to the URL checks that it works.
              Flat fields: <code>company_name</code> (required), <code>company_domain</code>, <code>company_country</code>, <code>company_description</code>, <code>owner_email</code>,
              <code> signal_title</code>, <code>signal_type</code>, <code>signal_summary</code>, <code>signal_url</code>, <code>signal_date</code>, <code>signal_relevance</code> (strong/medium/weak),
              <code> contact_name</code>, <code>contact_title</code>, <code>contact_email</code>, <code>contact_mobile</code>, <code>contact_linkedin</code>.
              If type or relevance is missing, the webhook's defaults are used. Duplicates are ignored, and new companies get an ICP fit evaluation automatically.
            </p>
            <pre className="code">{`curl -X POST <webhook URL> -H "Content-Type: application/json" -d '{
  "company_name": "Acme AB",
  "company_domain": "acme.se",
  "signal_type": "funding",
  "signal_title": "Acme raises 50 MSEK",
  "signal_summary": "Series A led by …",
  "signal_url": "https://…",
  "signal_date": "2026-11-20",
  "contact_name": "Eva Svensson",
  "contact_title": "CFO",
  "contact_email": "eva@acme.se"
}'`}</pre>
          </div>}
          {tab === 'api' && <div className="card">
            <h2>Send signals (Clay and API)</h2>
            <p className="muted" style={{ margin: 0 }}>Signals sent with this key only go to {ctx.tenant.name}.</p>
            <dl className="fields">
              <dt>Clay URL</dt><dd><CopyField value={`${origin}/api/ingest/clay`} /></dd>
              <dt>API URL</dt><dd><CopyField value={`${origin}/api/events`} /></dd>
              <dt>API key</dt><dd><CopyField value={keyRow?.ingest_key ?? ''} secret /></dd>
            </dl>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>
              In Clay: add an <b>HTTP API</b> column, method POST, the URL above and the header <code>x-api-key</code> with the key.
              Fields recognised: company_name, company_domain, company_country, company_description, owner_email, signal_type, signal_title, signal_summary, signal_url, signal_date, contact_name, contact_title, contact_email, contact_mobile, contact_linkedin. Companies and contacts without a signal can be sent as JSON to <code>/api/companies</code>.
            </p>
            <form action={rotateKey.bind(null, slug)}><button className="btn">Create new key (the old one stops working)</button></form>
          </div>}

          {tab === 'mcp' && <div className="card">
            <h2>Ask playdesc from Claude or ChatGPT</h2>
            <p className="muted" style={{ margin: 0 }}>
              With an MCP connector you can ask, for example, <i>“Which hot companies do I have today?”</i>, <i>“What has happened at Acme?”</i> or
              <i> “Mark the signal as emailed”</i> directly in Claude or ChatGPT. The link is personal: it gives access to {ctx.tenant.name} as {ctx.email}.
              Don’t share it – it works like a password.
            </p>
            {mcp ? (
              <>
                <dl className="fields">
                  <dt>Name</dt><dd><CopyField value={`playdesc – ${ctx.tenant.name}`} /></dd>
                  <dt>MCP server URL</dt><dd><CopyField value={`${origin}/api/mcp/${mcp.token}`} secret /></dd>
                  <dt>Authentication</dt><dd>None (the key is part of the URL)</dd>
                  <dt>Usage</dt><dd className="muted">{mcp.last_used_at ? `Last used ${new Date(mcp.last_used_at).toLocaleString('en-GB', { timeZone: 'Europe/Stockholm' })} · ${mcp.use_count} calls` : 'Not used yet'}</dd>
                </dl>
                <div className="acts">
                  <form action={createMcpLink.bind(null, slug)}><button className="btn">Create new link (the old one stops working)</button></form>
                  <form action={revokeMcpLink.bind(null, slug)}><button className="btn danger-btn">Turn off link</button></form>
                </div>
              </>
            ) : (
              <form action={createMcpLink.bind(null, slug)}><button className="btn-primary">Create my MCP link</button></form>
            )}
            <style>{GUIDE_CSS}</style>
            <div className="mcp-guides">
              <div>
                <h3>Claude</h3>
                <ol>
                  <li>Open <b>Settings → Connectors</b> in Claude (web or desktop).</li>
                  <li>Click <b>Add custom connector</b>.</li>
                  <li>Name: <b>playdesc</b>. URL: your MCP server URL above. Leave the OAuth fields empty.</li>
                  <li>Save, then enable the connector in a chat from the tools menu.</li>
                </ol>
                <p className="muted">On Team/Enterprise plans an owner may need to add the connector in the organization settings first.</p>
              </div>
              <div>
                <h3>ChatGPT</h3>
                <ol>
                  <li>Open <b>Settings → Apps &amp; Connectors → Advanced</b> and turn on <b>Developer mode</b>.</li>
                  <li>Choose <b>Create</b> (create connector).</li>
                  <li>Name: <b>playdesc</b>. MCP server URL: your URL above. Authentication: <b>None</b>.</li>
                  <li>Confirm that you trust the app and select playdesc in the chat.</li>
                </ol>
                <p className="muted">Menu names may differ slightly depending on version and plan.</p>
              </div>
            </div>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>
              Tools: <code>list_companies</code> (company register), <code>get_summary</code>, <code>get_context</code>, <code>get_listening_brief</code>, <code>get_hot_opportunities</code>, <code>list_signals</code>, <code>get_company</code>, <code>search</code>, <code>fetch</code>,
              <code>update_signal_status</code> (logs to CRM), <code>add_signal</code>, <code>save_company</code>, <code>save_contact</code>, <code>set_signal_sourcing</code> (add/remove companies in Signal Sourcing), <code>configure_signal_sourcing</code> (turn Signal Sourcing on/off and change its settings – admins) and <code>get_signal_sourcing</code>.
            </p>
          </div>}
        </div></div></div>
      </div>
    </div>
  );
}

async function loadIntake(tenantId: string, slug: string, hooks: Awaited<ReturnType<typeof listWebhooks>>) {
  const db = createAdminClient();
  const week = new Date(Date.now() - 7 * 86400e3).toISOString();
  const settings = await getIntake(tenantId);
  const stat = async (channels: string[]) => {
    const [{ count }, { data: last }] = await Promise.all([
      db.from('signal_log').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId).in('channel', channels).gte('received_at', week),
      db.from('signal_log').select('received_at').eq('tenant_id', tenantId).in('channel', channels).order('received_at', { ascending: false }).limit(1).maybeSingle(),
    ]);
    return { week: count ?? 0, last: last ? new Date(last.received_at).toLocaleString('sv-SE', { timeZone: 'Europe/Stockholm' }).slice(0, 16) : null };
  };
  const [w, a, m] = await Promise.all([stat(['webhook']), stat(['api', 'clay']), stat(['mcp'])]);
  const stats: ChannelStat[] = [
    { key: 'webhook', label: 'Webhook', what: 'A secret URL per source. Clay, Zapier, Make or any system POSTs JSON to it – no API key needed.', setup: `/t/${slug}/settings?tab=webhooks`, setupLabel: 'Webhook URLs', ...w },
    { key: 'api', label: 'API', what: 'Your own systems send signals, companies and contacts with an API key (POST /api/v1/signals). Includes Clay’s HTTP API column.', setup: `/t/${slug}/settings?tab=system`, setupLabel: 'API keys', ...a },
    { key: 'mcp', label: 'MCP (Claude / ChatGPT)', what: 'Claude or ChatGPT adds signals with the add_signal tool while researching companies for you.', setup: `/t/${slug}/settings?tab=mcp`, setupLabel: 'MCP link', ...m },
  ];
  const withMapping: HookForMapping[] = await Promise.all(hooks.map(async (h) => {
    const { data: last } = await db.from('signal_log').select('payload, received_at').eq('tenant_id', tenantId).eq('channel', 'webhook').eq('channel_ref', h.name)
      .not('payload', 'is', null).order('received_at', { ascending: false }).limit(1).maybeSingle();
    const mapping = parseMapping(h.mapping);
    let item: any = last?.payload ?? null;
    if (item && !Array.isArray(item) && typeof item === 'object') {
      const list = ['signals', 'events', 'records', 'data', 'items'].map((k) => item[k]).find(Array.isArray);
      if (list) item = list[0];
    } else if (Array.isArray(item)) item = item[0];
    let preview: HookForMapping['preview'] = null;
    if (item && typeof item === 'object') {
      const r = applyMapping(item, mapping);
      try {
        const n = fromClay(r.flat);
        preview = {
          about: r.about === 'auto' ? 'Decided per signal' : r.about === 'contact' ? 'A person' : 'The company',
          company: n.company_unknown ? '(from the person)' : [n.company.name, n.company.domain].filter(Boolean).join(' · '),
          person: n.contact ? [n.contact.full_name, n.contact.email].filter(Boolean).join(' · ') : null,
          date: n.event.occurred_at ?? null, title: n.event.title, type: n.event.type, details: r.details ? Object.keys(r.details).length : 0,
        };
      } catch (e: any) {
        preview = { about: '', company: null, person: null, date: null, title: null, type: null, details: 0,
          error: 'Could not be read: ' + (e?.issues ? e.issues.map((i: any) => i.path.join('.')).join(', ') + ' missing' : String(e?.message ?? e)) };
      }
    }
    return {
      id: h.id, name: h.name, mapping, sample: item && typeof item === 'object' ? listPaths(item) : [],
      sampleAt: last ? new Date(last.received_at).toLocaleString('sv-SE', { timeZone: 'Europe/Stockholm' }).slice(0, 16) : null, preview,
    };
  }));
  return { settings, stats, hooks: withMapping };
}

const JOB_LABELS: Record<string, string> = { 'send-scheduled': 'Sending', 'crm-sync': 'CRM sync', slack: 'Slack' };
const COUNT_LABELS: Record<string, string> = {
  emails_sent: 'emails sent', emails_failed: 'emails failed', emails_retried: 'emails to retry', emails_blocked: 'emails stopped (do not contact)',
  linkedin_checked: 'LinkedIn invites checked', linkedin_accepted: 'invites accepted', linkedin_sent: 'LinkedIn messages sent', linkedin_failed: 'LinkedIn messages failed',
  linkedin_blocked: 'LinkedIn stopped (do not contact)', linkedin_expired: 'invites expired', icp_evaluated: 'ICP fits evaluated',
  crm_syncs: 'CRM synced', crm_companies: 'companies', crm_contacts: 'contacts', slack_posted: 'posted to Slack',
};
function countsText(summary: unknown) {
  if (!summary || typeof summary !== 'object') return '';
  return Object.entries(summary as Record<string, number>).filter(([k, v]) => k !== 'crm_syncs' && typeof v === 'number' && v > 0)
    .map(([k, v]) => `${v} ${COUNT_LABELS[k] ?? k}`).join(' · ');
}
function agoText(iso?: string | null) {
  if (!iso) return 'never';
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  return m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
}

const SETTINGS_NAV = (users: number): { label: string; items: [string, string, string][] }[] => [
  { label: 'General', items: [
    ['integrations', 'Integrations', 'CRM, AI, LinkedIn'],
    ['icp', 'ICP & fit', 'Who you sell to'],
    ['sending', 'Sending rules', 'When and how much is sent'],
    ['emails', 'Emails', 'Language and writing rules'],
    ['users', `Users (${users})`, 'Members and roles'],
    ['blocklist', 'Do not contact', 'People never to contact'],
    ['calllist', 'Call list', 'Public list for callers'],
  ] },
  { label: 'Signals in', items: [
    ['intake', 'Signal intake', 'Channels, mapping, matching'],
    ['webhooks', 'Webhooks', 'Secret URLs per source'],
    ['system', 'Own systems (API)', 'API keys'],
    ['api', 'Clay', 'Clay HTTP column'],
    ['mcp', 'Claude & ChatGPT (MCP)', 'Connector link'],
  ] },
  { label: 'Data', items: [['data', 'Data', 'Delete signals'], ['health', 'System health', 'Jobs and errors']] },
];
