import 'server-only';
import { getAi } from './ai';
import { getCrm } from './crm';
import type { CrmInsight } from './crm/types';
import { getEmailDefaults } from './email-settings';
import { getLinkup } from './linkup';
import { searchMail, type MailHit } from './mailbox';
import type { SourceItem } from './message-refs';
import { createAdminClient } from './supabase/admin';

export type SourceStatus = { key: string; label: string; status: 'ok' | 'empty' | 'not_connected' | 'error'; detail: string };
export type BriefContent = {
  verdict: 'go' | 'caution' | 'stop';
  headline: string;
  must_know: string[];
  relationship: string[];
  people: { name: string; notes: string[] }[];
  watch_out: string[];
  openers: string[];
  web_sources?: { url: string; title: string | null }[];
};
/** Originalkällorna bakom researchen. Mejl har en ägare och visas bara för den vars inkorg de kommer från. */
type Evidence = Omit<SourceItem, 'id'> & { owner?: string };
export type Brief = { id: string; created_at: string; created_by: string; verdict: BriefContent['verdict']; content: BriefContent; sources: SourceStatus[] };

const withTimeout = <T,>(p: Promise<T>, ms: number, what: string) =>
  Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`${what} timed out`)), ms))]);
const msg = (e: unknown) => String((e as any)?.message ?? e).slice(0, 200);
/** LinkedIn-profilen som läsbar text. */
function readable(x: any, depth = 0): string {
  if (x == null || depth > 5) return '';
  if (Array.isArray(x)) return x.map((v) => readable(v, depth + 1)).filter(Boolean).join('\n');
  if (typeof x === 'object') return Object.entries(x).map(([k, v]) => {
    if (v == null || v === '' || /url|picture|image|urn|^id$|_id$/i.test(k)) return '';
    const t = readable(v, depth + 1);
    return t ? (typeof v === 'object' ? t : `${k.replace(/_/g, ' ')}: ${t}`) : '';
  }).filter(Boolean).join('\n');
  return String(x);
}
const day = (s: string | null | undefined) => (s ? String(s).slice(0, 10) : '');

/** Samlar allt vi vet om bolaget och personerna från alla kopplade källor och låter AI:n sammanfatta det inför en kontakt. */
export async function buildBrief(tenantId: string, companyId: string, userEmail: string): Promise<Brief> {
  const db = createAdminClient();
  const { data: c } = await db.from('companies')
    .select('id, name, domain, industry, employees, country, description, linkedin_url, crm_id, crm_url, owner_email')
    .eq('tenant_id', tenantId).eq('id', companyId).maybeSingle();
  if (!c) throw new Error('Company not found.');
  const since = new Date(Date.now() - 365 * 864e5).toISOString();
  const [contactsR, eventsR, sendsR, schedR, liR, actR] = await Promise.all([
    db.from('contacts').select('id, full_name, title, email, linkedin_url').eq('tenant_id', tenantId).eq('company_id', companyId).limit(15),
    db.from('events').select('id, type, source, title, summary, occurred_at, status, handled_at').eq('tenant_id', tenantId).eq('company_id', companyId)
      .gte('occurred_at', since).order('occurred_at', { ascending: false }).limit(25),
    db.from('email_sends').select('user_email, to_email, subject, sent_at').eq('tenant_id', tenantId).eq('company_id', companyId).order('sent_at', { ascending: false }).limit(15),
    db.from('scheduled_emails').select('user_email, to_email, subject, send_at, status').eq('tenant_id', tenantId).eq('company_id', companyId).in('status', ['scheduled', 'sending']).limit(10),
    db.from('linkedin_outreach').select('user_email, profile_url, status, invited_at, connected_at, message_sent_at, contact_id').eq('tenant_id', tenantId).eq('company_id', companyId).limit(15),
    db.from('activities').select('type, direction, subject, note, outcome, actor, occurred_at, source').eq('tenant_id', tenantId).eq('company_id', companyId)
      .order('occurred_at', { ascending: false }).limit(20),
  ]);
  const contacts = contactsR.data ?? [];
  const eventIds = (eventsR.data ?? []).map((e) => e.id);
  const { data: acts } = eventIds.length
    ? await db.from('event_actions').select('event_id, user_email, action, created_at').in('event_id', eventIds).order('created_at', { ascending: false }).limit(40)
    : { data: [] as any[] };

  const sources: SourceStatus[] = [];
  const internal = {
    company: c, contacts,
    signals: (eventsR.data ?? []).map((e) => ({ date: day(e.occurred_at), type: e.type, source: e.source, title: e.title, summary: e.summary?.slice(0, 300), status: e.status })),
    team_actions_on_signals: (acts ?? []).map((a: any) => ({ date: day(a.created_at), by: a.user_email, action: a.action })),
    emails_sent_from_playdesc: (sendsR.data ?? []).map((s) => ({ date: day(s.sent_at), by: s.user_email, to: s.to_email, subject: s.subject })),
    emails_scheduled: (schedR.data ?? []).map((s) => ({ send_at: day(s.send_at), by: s.user_email, to: s.to_email, subject: s.subject })),
    linkedin_outreach: (liR.data ?? []).map((o) => ({ by: o.user_email, profile: o.profile_url, status: o.status, invited: day(o.invited_at), connected: day(o.connected_at), messaged: day(o.message_sent_at) })),
    logged_activities: (actR.data ?? []).map((a) => ({ date: day(a.occurred_at), type: a.type, direction: a.direction, subject: a.subject, note: a.note?.slice(0, 300), outcome: a.outcome, by: a.actor })),
  };
  const touches = internal.emails_sent_from_playdesc.length + internal.linkedin_outreach.length + internal.logged_activities.length + internal.team_actions_on_signals.length;
  sources.push({ key: 'playdesc', label: 'playdesc', status: 'ok', detail: `${internal.signals.length} signals, ${touches} earlier touches by the team` });

  const ai = await getAi(tenantId);
  if (!ai) throw new Error('Connect ChatGPT or Claude under Settings → Integrations first.');

  // CRM
  const crmP = (async (): Promise<CrmInsight | null> => {
    const crm = await getCrm(tenantId).catch(() => null);
    if (!crm) { sources.push({ key: 'crm', label: 'CRM', status: 'not_connected', detail: 'No CRM connected' }); return null; }
    try {
      const r = await withTimeout(crm.companyInsight(c.crm_id, c.domain), 25_000, crm.label);
      if (!r.found) sources.push({ key: 'crm', label: crm.label, status: 'empty', detail: 'The company is not in the CRM' });
      else sources.push({ key: 'crm', label: crm.label, status: r.warnings.length ? 'error' : 'ok',
        detail: `${r.deals.length} deals, ${r.timeline.length} notes/activities${r.warnings.length ? ` – some data missing (${r.warnings[0]})` : ''}` });
      return r;
    } catch (e) { sources.push({ key: 'crm', label: crm.label, status: 'error', detail: msg(e) }); return null; }
  })();

  // Mejl (din egen inkorg)
  const mailP = (async (): Promise<MailHit[]> => {
    try {
      const r = await withTimeout(searchMail(userEmail, { domain: c.domain, emails: contacts.map((p) => p.email).filter(Boolean) as string[] }, 15), 25_000, 'Mail');
      if (!r.mailboxes) { sources.push({ key: 'mail', label: 'Your mailbox', status: 'not_connected', detail: 'No mailbox connected under “My mailbox”' }); return []; }
      if (r.errors.length && !r.hits.length) sources.push({ key: 'mail', label: 'Your mailbox', status: 'error', detail: r.errors[0] });
      else sources.push({ key: 'mail', label: 'Your mailbox', status: r.hits.length ? 'ok' : 'empty', detail: r.hits.length ? `${r.hits.length} emails with the company` : 'No emails with the company found' });
      return r.hits;
    } catch (e) { sources.push({ key: 'mail', label: 'Your mailbox', status: 'error', detail: msg(e) }); return []; }
  })();

  // LinkedIn via LinkupAPI
  const liP = (async () => {
    const li = await getLinkup(tenantId).catch(() => null);
    if (!li) { sources.push({ key: 'linkedin', label: 'LinkedIn', status: 'not_connected', detail: 'LinkupAPI not connected' }); return [] as any[]; }
    const people = contacts.filter((p) => p.linkedin_url).slice(0, 5);
    if (!people.length) { sources.push({ key: 'linkedin', label: 'LinkedIn', status: 'empty', detail: 'No saved contacts with a LinkedIn profile' }); return []; }
    const errs: string[] = [];
    const out = await Promise.all(people.map(async (p) => {
      try {
        const d = await withTimeout(li.getProfileDetails(p.linkedin_url!), 25_000, 'LinkedIn');
        return { name: p.full_name, connected_to_you: d.connected, profile: d.raw };
      } catch (e) { errs.push(msg(e)); return null; }
    }));
    const ok = out.filter(Boolean);
    if (ok.length) await li.ok().catch(() => null); else if (errs.length) await li.fail(errs[0]).catch(() => null);
    sources.push({ key: 'linkedin', label: 'LinkedIn', status: ok.length ? 'ok' : 'error',
      detail: ok.length ? `${ok.length} profiles read${ok.some((x: any) => x.connected_to_you) ? ', you are connected to some' : ''}` : errs[0] ?? 'Could not read profiles' });
    return ok;
  })();

  // Webben
  const webP = (async () => {
    try {
      const r = await withTimeout(ai.searchWeb(
        `Find recent news (last 6 months) about the company ${c.name}${c.domain ? ` (${c.domain})` : ''}: layoffs, funding, acquisitions, leadership changes, ` +
        `financial trouble, lawsuits, scandals, big launches, expansion. Also note anything about these people: ${contacts.slice(0, 5).map((p) => `${p.full_name}${p.title ? ` (${p.title})` : ''}`).join(', ') || 'n/a'}. ` +
        'Be factual and short, with dates. Say plainly if nothing notable was found.'), 60_000, 'Web search');
      sources.push({ key: 'web', label: 'Web & news', status: r.text ? 'ok' : 'empty', detail: r.sources.length ? `${r.sources.length} sources` : 'Nothing notable found' });
      return r;
    } catch (e) { sources.push({ key: 'web', label: 'Web & news', status: 'error', detail: msg(e) }); return null; }
  })();

  const [crm, mail, linkedin, web] = await Promise.all([crmP, mailP, liP, webP]);
  const { language } = await getEmailDefaults(tenantId);

  const prompt = `You are a sales assistant. ${userEmail} is about to reach out to someone at ${c.name}. Go through everything below from the connected sources and tell them what they NEED TO KNOW before contacting anyone there.
Look especially for: existing customer / open deal / lost deal, someone in the team already in contact or recently contacted (avoid double outreach), complaints or negative tone, unanswered emails, promises made, who owns the account, personal connection on LinkedIn, job changes, news like layoffs/funding/acquisitions, and anything that makes contact a bad idea right now.
Only state things supported by the data. If a source has nothing, don't invent. Be concrete with dates and names.

Write the answer in ${language}. Return ONLY JSON:
{"verdict":"go|caution|stop","headline":"one sentence with the most important takeaway","must_know":["..."],"relationship":["history and status of the relationship: CRM, emails, LinkedIn, team touches"],"people":[{"name":"...","notes":["..."]}],"watch_out":["risks / things not to say or do"],"openers":["2-3 concrete, natural angles for the first message based on the facts"]}
verdict: "stop" if contact should not happen now (e.g. ongoing complaint, colleague in active dialogue, explicit opt-out), "caution" if there is something to handle carefully, otherwise "go".

DATA FROM playdesc:
${JSON.stringify(internal).slice(0, 14000)}

CRM:
${crm ? JSON.stringify(crm).slice(0, 10000) : 'not available'}

${userEmail.toUpperCase()}'S MAILBOX (emails with the company, newest first):
${mail.length ? JSON.stringify(mail).slice(0, 8000) : 'none found / not available'}

LINKEDIN PROFILES (via LinkupAPI):
${linkedin.length ? JSON.stringify(linkedin).slice(0, 12000) : 'not available'}

WEB & NEWS:
${web?.text ? web.text.slice(0, 5000) : 'not available'}`;

  const raw = await ai.complete(prompt, 2500);
  const m = raw.match(/\{[\s\S]*\}/);
  let parsed: any = {};
  try { parsed = m ? JSON.parse(m[0]) : {}; } catch { parsed = {}; }
  const list = (x: unknown) => (Array.isArray(x) ? x.map((s) => String(s)).filter(Boolean).slice(0, 10) : []);
  const content: BriefContent = {
    verdict: ['go', 'caution', 'stop'].includes(parsed.verdict) ? parsed.verdict : 'caution',
    headline: String(parsed.headline ?? '').slice(0, 400) || raw.slice(0, 400),
    must_know: list(parsed.must_know), relationship: list(parsed.relationship),
    people: Array.isArray(parsed.people) ? parsed.people.slice(0, 8).map((p: any) => ({ name: String(p?.name ?? ''), notes: list(p?.notes) })).filter((p: any) => p.name && p.notes.length) : [],
    watch_out: list(parsed.watch_out), openers: list(parsed.openers).slice(0, 4),
    web_sources: web?.sources?.slice(0, 6) ?? [],
  };
  const evidence: Evidence[] = [
    ...mail.map((h): Evidence => ({ kind: 'email', owner: userEmail.toLowerCase(), label: 'Email in your mailbox', title: h.subject || '(no subject)', detail: h.snippet, at: h.date || null, url: h.url ?? null, href: null, note: `From ${h.from} to ${h.to}` })),
    ...(crm?.found ? [
      ...(Object.keys(crm.facts).length ? [{ kind: 'crm', label: 'CRM · company', title: c.name, detail: Object.entries(crm.facts).map(([k, v]) => `${k}: ${v}`).join('\n'), at: null, url: crm.url ?? null, href: null, note: null } as Evidence] : []),
      ...crm.deals.map((d): Evidence => ({ kind: 'crm', label: 'CRM · deal', title: d.name, detail: [d.stage && `Stage: ${d.stage}`, d.amount && `Amount: ${d.amount}`, d.closeDate && `Close date: ${d.closeDate}`].filter(Boolean).join('\n'), at: null, url: crm.url ?? null, href: null, note: null })),
      ...crm.timeline.map((t): Evidence => ({ kind: 'crm', label: `CRM · ${t.kind}`, title: t.text.split(/[:\n]/)[0].slice(0, 120) || t.kind, detail: t.text, at: t.date || null, url: crm.url ?? null, href: null, note: null })),
    ] : []),
    ...linkedin.map((l: any): Evidence => ({ kind: 'linkedin', label: 'LinkedIn profile', title: l.name, detail: readable(l.profile).slice(0, 4000), at: null,
      url: contacts.find((p) => p.full_name === l.name)?.linkedin_url ?? null, href: null, note: l.connected_to_you ? 'You are connected' : null })),
    ...(web?.text ? [{ kind: 'web', label: 'Web & news', title: `Web search about ${c.name}`, detail: web.text.slice(0, 5000), at: new Date().toISOString(), url: null, href: null, note: null, links: web.sources.slice(0, 10).map((s) => ({ url: s.url, title: s.title })) } as Evidence] : []),
  ];
  const order = ['playdesc', 'crm', 'mail', 'linkedin', 'web'];
  sources.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
  const { data: row, error } = await db.from('company_briefs')
    .insert({ tenant_id: tenantId, company_id: companyId, created_by: userEmail, verdict: content.verdict, content, sources })
    .select('id, created_at, created_by, verdict, content, sources').single();
  if (error) throw new Error(error.message);
  const { error: evErr } = await db.from('company_brief_evidence').insert({ brief_id: row.id, tenant_id: tenantId, evidence });
  if (evErr) console.error('brief evidence', evErr.message);
  return row as Brief;
}

export async function latestBrief(tenantId: string, companyId: string): Promise<Brief | null> {
  const { data } = await createAdminClient().from('company_briefs').select('id, created_at, created_by, verdict, content, sources')
    .eq('tenant_id', tenantId).eq('company_id', companyId).order('created_at', { ascending: false }).limit(1).maybeSingle();
  return (data as Brief) ?? null;
}

/** Finns originalkällorna sparade? Research från före den funktionen görs om när ett nytt utkast skrivs. */
async function hasEvidence(briefId: string) {
  const { count } = await createAdminClient().from('company_brief_evidence').select('brief_id', { count: 'exact', head: true }).eq('brief_id', briefId);
  return Boolean(count);
}

/**
 * Originalkällorna i den senaste researchen. Mejl ur en kollegas inkorg visas aldrig – då (och för äldre research utan sparade källor)
 * läggs AI:ns sammanfattning till, så att påståenden ändå kan spåras dit.
 */
export async function briefEvidence(tenantId: string, companyId: string, userEmail: string): Promise<{ evidence: Omit<SourceItem, 'id'>[] }> {
  const { data } = await createAdminClient().from('company_briefs').select('created_at, created_by, content, company_brief_evidence(evidence)')
    .eq('tenant_id', tenantId).eq('company_id', companyId).order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (!data) return { evidence: [] };
  const content = data.content as BriefContent;
  const ev = (data as any).company_brief_evidence; // en-till-en: objekt (eller lista beroende på klient)
  const raw = (Array.isArray(ev) ? ev[0] : ev)?.evidence;
  const all: Evidence[] = Array.isArray(raw) ? raw : [];
  const mine = all.filter((e) => !e.owner || e.owner === userEmail.toLowerCase());
  const evidence: Omit<SourceItem, 'id'>[] = mine.map(({ owner: _o, ...e }) => e);
  if (!all.length || mine.length < all.length) {
    const lines = [content.headline, ...(content.must_know ?? []), ...(content.relationship ?? []), ...(content.people ?? []).flatMap((p) => p.notes.map((n) => `${p.name}: ${n}`))].filter(Boolean);
    evidence.push({ kind: 'research', label: 'AI research summary', title: 'Summary of CRM, mailbox, LinkedIn and web', detail: lines.join('\n'), at: data.created_at, url: null, href: null,
      note: mine.length < all.length ? `Made by ${data.created_by} – partly based on emails in their mailbox, which only they can open` : 'The original sources were not saved with this research',
      links: (content.web_sources ?? []).map((s) => ({ url: s.url, title: s.title })) });
  }
  return { evidence };
}

/** Hur gammal en research får vara för att återanvändas när ett utkast skrivs. */
export const BRIEF_REUSE_HOURS = 48;

/**
 * Researchen som utkast ska bygga på: den senaste om den är färsk (eller om vi bara reviderar ett utkast),
 * annars körs en ny mot alla kopplade system. Fel stoppar inte utkastet – då skrivs det utan research.
 */
export async function ensureBrief(tenantId: string, companyId: string, userEmail: string, opts: { reuseAny?: boolean } = {}) {
  const last = await latestBrief(tenantId, companyId).catch(() => null);
  const fresh = last && (opts.reuseAny || (Date.now() - new Date(last.created_at).getTime() < BRIEF_REUSE_HOURS * 3600e3 && await hasEvidence(last.id).catch(() => true)));
  if (fresh) return { brief: last, ran: false as const };
  try { return { brief: await buildBrief(tenantId, companyId, userEmail), ran: true as const }; }
  catch (e) { return { brief: last, ran: false as const, error: msg(e) }; }
}

/** Researchen som text i skrivprompten. */
export function briefPrompt(b: Brief | null, companyName: string) {
  if (!b) return '';
  const c = b.content;
  const lines = (t: string, xs: string[]) => (xs.length ? `${t}:\n${xs.map((x) => `- ${x}`).join('\n')}\n` : '');
  return `RESEARCH FROM ALL CONNECTED SYSTEMS (CRM, the rep's mailbox, LinkedIn, web/news, playdesc history) about ${companyName}, ${b.created_at.slice(0, 10)}.
This is the most important context – the message MUST be consistent with it:
- Recommendation: ${c.verdict === 'stop' ? 'HOLD OFF – contact is not advisable right now' : c.verdict === 'caution' ? 'BE CAREFUL' : 'good to go'}. ${c.headline}
${lines('Must know', c.must_know)}${lines('Relationship so far (do not pretend it is a first contact if there is history; refer to earlier contact naturally where relevant)', c.relationship)}${c.people.length ? `People:\n${c.people.map((p) => `- ${p.name}: ${p.notes.join('; ')}`).join('\n')}\n` : ''}${lines('Watch out – never do or say this', c.watch_out)}${lines('Good angles to open with', c.openers)}Never reveal where internal information comes from (no "I saw in our CRM", no quoting other people's emails). Do not invent anything beyond this research and the signals.

`;
}
