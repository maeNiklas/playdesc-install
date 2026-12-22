'use server';

import { blockMatcher, blockedReason, listBlocklist } from '@/lib/blocklist';

import { briefPrompt, ensureBrief } from '@/lib/precontact';

import { revalidatePath } from 'next/cache';
import { getTenantContext } from '@/lib/auth';
import { upsertContact } from '@/lib/ingest';
import { getLinkup, type LinkedInPerson } from '@/lib/linkup';
import { normalizeDomain } from '@/lib/normalize';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAi } from '@/lib/ai';
import { contextPrompt } from '@/lib/context';
import { getEmailDefaults, getEmailInstructions, instructionsPrompt } from '@/lib/email-settings';
import { linkedInSendTime, skipDaysOff, swedishTime } from '@/lib/work-hours';
import { getSendingSettings, sendingStop } from '@/lib/sending-settings';
import { getLinkedInSettings, nextWindowOpen } from '@/lib/linkedin-queue';

const NOT_CONNECTED = 'Connect LinkupAPI under Settings → Integrations first.';

async function companyFor(tenantId: string, companyId: string) {
  const { data } = await createAdminClient().from('companies').select('id, name, domain, linkedin_url, description, industry, employees')
    .eq('tenant_id', tenantId).eq('id', companyId).maybeSingle();
  return data;
}

/** Söker personer på bolaget via LinkedIn (LinkupAPI), t.ex. title "CFO". */
export async function searchLinkedInPeople(slug: string, companyId: string, title: string) {
  const ctx = await getTenantContext(slug);
  const li = await getLinkup(ctx.tenant.id);
  if (!li) return { error: NOT_CONNECTED };
  const c = await companyFor(ctx.tenant.id, companyId);
  if (!c) return { error: 'Company not found.' };
  try {
    const people = await li.searchPeople({ companyUrl: c.linkedin_url, companyName: c.linkedin_url ? null : c.name, title: title.trim() || null, total: 15 });
    await li.ok();
    const { data: existing } = await createAdminClient().from('contacts').select('linkedin_url, full_name').eq('tenant_id', ctx.tenant.id).eq('company_id', companyId);
    const known = new Set((existing ?? []).flatMap((p) => [p.linkedin_url?.replace(/\/$/, '').toLowerCase(), p.full_name?.toLowerCase()]).filter(Boolean));
    const match = blockMatcher(await listBlocklist(ctx.tenant.id));
    return { people: people.map((p) => ({
      ...p, saved: known.has(p.linkedin_url?.replace(/\/$/, '').toLowerCase() ?? '') || known.has(p.name.toLowerCase()),
      blocked_reason: match({ full_name: p.name, linkedin_url: p.linkedin_url }, c.name, companyId),
    })) };
  } catch (e) {
    await li.fail(e);
    return { error: String((e as any)?.message ?? e) };
  }
}

/** Sparar en LinkedIn-träff som kontakt på bolaget. */
export async function addLinkedInContact(slug: string, companyId: string, p: LinkedInPerson) {
  const ctx = await getTenantContext(slug);
  const c = await companyFor(ctx.tenant.id, companyId);
  if (!c) return { error: 'Company not found.' };
  if (!p?.name?.trim()) return { error: 'The person has no name.' };
  try {
    await upsertContact(createAdminClient(), ctx.tenant.id, companyId, {
      full_name: p.name.trim().slice(0, 200), title: p.title?.slice(0, 300) ?? undefined, linkedin_url: p.linkedin_url ?? undefined,
    });
  } catch (e) { return { error: String((e as any)?.message ?? e) }; }
  revalidatePath(`/t/${slug}`, 'layout');
  return { ok: true };
}

/** Fyller i tomma bolagsfakta (beskrivning, bransch, storlek, LinkedIn-URL) från LinkedIn. */
export async function enrichCompanyFromLinkedIn(slug: string, companyId: string) {
  const ctx = await getTenantContext(slug);
  const li = await getLinkup(ctx.tenant.id);
  if (!li) return { error: NOT_CONNECTED };
  const c = await companyFor(ctx.tenant.id, companyId);
  if (!c) return { error: 'Company not found.' };
  try {
    let info = null;
    if (c.linkedin_url) info = await li.getCompany(c.linkedin_url);
    else {
      const hits = await li.searchCompanies(c.name, 5);
      const dom = normalizeDomain(c.domain);
      const match = hits.find((h) => dom && normalizeDomain(h.website) === dom) ?? hits.find((h) => h.name?.toLowerCase() === c.name.toLowerCase()) ?? null;
      if (!match) return { error: `Could not find ${c.name} on LinkedIn with confidence. Add the company's LinkedIn URL and try again.` };
      info = match.linkedin_url ? { ...match, ...(await li.getCompany(match.linkedin_url).catch(() => ({}))) } : match;
    }
    await li.ok();
    const patch: Record<string, unknown> = {};
    if (!c.description && info.description) patch.description = info.description.slice(0, 2000);
    if (!c.industry && info.industry) patch.industry = info.industry;
    if (!c.employees && info.employees) patch.employees = info.employees;
    if (!c.linkedin_url && info.linkedin_url) patch.linkedin_url = info.linkedin_url;
    if (!c.domain && info.website) patch.domain = normalizeDomain(info.website);
    if (Object.keys(patch).length) {
      const { error } = await createAdminClient().from('companies').update(patch).eq('id', c.id);
      if (error) return { error: error.message };
    }
    revalidatePath(`/t/${slug}`, 'layout');
    return { ok: Object.keys(patch).length ? `Updated: ${Object.keys(patch).join(', ').replace('_', ' ')}` : 'Nothing new – all fields were already filled.' };
  } catch (e) {
    await li.fail(e);
    return { error: String((e as any)?.message ?? e) };
  }
}

// ---------- LinkedIn-utskick: kontaktförfrågan + meddelande ----------

type OutreachRow = {
  id: string; status: string; invite_note: string | null; message: string | null; delay_days: number; invited_at: string | null;
  connected_at: string | null; message_send_at: string | null; message_sent_at: string | null; last_checked_at: string | null; error: string | null; created_at: string;
};
const OUT_COLS = 'id, status, invite_note, message, delay_days, invited_at, connected_at, message_send_at, message_sent_at, last_checked_at, error, created_at';

async function contactFor(tenantId: string, contactId: string) {
  const { data } = await createAdminClient().from('contacts').select('id, full_name, title, linkedin_url, company_id, companies(name)')
    .eq('tenant_id', tenantId).eq('id', contactId).maybeSingle();
  return data as null | { id: string; full_name: string; title: string | null; linkedin_url: string | null; company_id: string; companies: { name: string } | null };
}

/** Läser om vi är kontakter på LinkedIn och senaste utskicket till personen. */
export async function linkedinOutreachState(slug: string, contactId: string) {
  const ctx = await getTenantContext(slug);
  const li = await getLinkup(ctx.tenant.id);
  if (!li) return { error: NOT_CONNECTED };
  const p = await contactFor(ctx.tenant.id, contactId);
  if (!p) return { error: 'Contact not found.' };
  if (!p.linkedin_url) return { error: `${p.full_name} has no LinkedIn URL.` };
  const { data: rows } = await createAdminClient().from('linkedin_outreach').select(OUT_COLS)
    .eq('tenant_id', ctx.tenant.id).eq('contact_id', contactId).order('created_at', { ascending: false }).limit(5);
  const { off } = (await getSendingSettings(ctx.tenant.id)).email;
  for (const r of rows ?? []) if (r.status === 'message_scheduled' && r.message_send_at) r.message_send_at = skipDaysOff(new Date(r.message_send_at), off).toISOString();
  let connected: boolean | null = null;
  let checkError: string | null = null;
  try { connected = (await li.getProfile(p.linkedin_url)).connected; } catch (e: any) { checkError = String(e?.message ?? e); await li.fail(e); }
  return { connected, checkError, outreach: (rows ?? []) as OutreachRow[] };
}

/**
 * Startar utskick. Är vi redan kontakter skickas meddelandet nu eller efter X dagar (oavsett arbetstid).
 * Annars skickas en kontaktförfrågan direkt, och meddelandet skickas X dagar efter att den accepterats.
 */
export async function startLinkedInOutreach(slug: string, contactId: string, input: { note?: string; message?: string; delayDays?: number }) {
  const ctx = await getTenantContext(slug);
  const li = await getLinkup(ctx.tenant.id);
  if (!li) return { error: NOT_CONNECTED };
  const p = await contactFor(ctx.tenant.id, contactId);
  if (!p?.linkedin_url) return { error: 'This contact has no LinkedIn URL.' };
  const blocked = await blockedReason(ctx.tenant.id, contactId);
  if (blocked) return { error: `This person is on the do-not-contact list: ${blocked}` };
  const note = (input.note ?? '').trim();
  const message = (input.message ?? '').trim();
  const delay = Math.max(0, Math.min(60, Math.round(Number(input.delayDays ?? 1))));
  if (note.length > 300) return { error: 'The connection note can be at most 300 characters.' };
  if (/\[Your name\]/i.test(note + message)) return { error: 'Replace [Your name] before sending.' };
  const db = createAdminClient();
  const { data: open } = await db.from('linkedin_outreach').select('id').eq('tenant_id', ctx.tenant.id).eq('contact_id', contactId)
    .in('status', ['queued', 'invite_pending', 'message_scheduled', 'sending']).limit(1).maybeSingle();
  if (open) return { error: 'There is already an active LinkedIn outreach to this person – cancel it first.' };
  const now = new Date();
  const base = { tenant_id: ctx.tenant.id, company_id: p.company_id, contact_id: p.id, user_email: ctx.email, profile_url: p.linkedin_url, invite_note: note || null, message: message || null, delay_days: delay };
  // Paus eller stoppdag: inget går ut nu, det väntar i stället.
  const rules = await getSendingSettings(ctx.tenant.id);
  const stop = sendingStop(rules);
  try {
    const { connected } = await li.getProfile(p.linkedin_url);
    if (connected) {
      if (!message) return { error: `You are already connected with ${p.full_name} – write a message to send.` };
      if (delay === 0 && !stop) {
        await li.sendMessage(p.linkedin_url, message);
        await db.from('linkedin_outreach').insert({ ...base, status: 'message_sent', connected_at: now.toISOString(), message_sent_at: now.toISOString() });
        await li.ok();
        revalidatePath(`/t/${slug}`, 'layout');
        return { ok: `Message sent to ${p.full_name} on LinkedIn.` };
      }
      const at = linkedInSendTime(delay, now);
      const { error } = await db.from('linkedin_outreach').insert({ ...base, status: 'message_scheduled', connected_at: now.toISOString(), message_send_at: at.toISOString() });
      if (error) return { error: error.message };
      revalidatePath(`/t/${slug}`, 'layout');
      if (rules.paused) return { ok: `All sending is paused – the message to ${p.full_name} is saved and goes out once sending is turned on again.` };
      return { ok: `Already connected – the message to ${p.full_name} is scheduled for ${swedishTime(skipDaysOff(at, rules.email.off))} (Swedish time).`, send_at: at.toISOString() };
    }
    if (stop) {
      const { error } = await db.from('linkedin_outreach').insert({ ...base, status: 'queued', queued_at: now.toISOString() });
      if (error) return { error: error.message };
      revalidatePath(`/t/${slug}`, 'layout');
      const ls = await getLinkedInSettings(ctx.tenant.id);
      return { ok: `${stop} – the connection request to ${p.full_name} is waiting in the LinkedIn queue${rules.paused || ls.paused ? ' until sending is turned on again' : ` and goes out from ${swedishTime(nextWindowOpen(ls, now))} (Swedish time)`}.` };
    }
    await li.invite(p.linkedin_url, note || null);
    await db.from('linkedin_outreach').insert({ ...base, status: 'invite_pending', invited_at: now.toISOString(), last_checked_at: now.toISOString() });
    await li.ok();
    revalidatePath(`/t/${slug}`, 'layout');
    return { ok: message
      ? `Connection request sent to ${p.full_name}. The message goes out ${delay === 0 ? 'as soon as' : `${delay} day${delay > 1 ? 's' : ''} after`} they accept.`
      : `Connection request sent to ${p.full_name}.` };
  } catch (e) {
    await li.fail(e);
    return { error: String((e as any)?.message ?? e) };
  }
}

export async function cancelLinkedInOutreach(slug: string, id: string) {
  const ctx = await getTenantContext(slug);
  const { error } = await createAdminClient().from('linkedin_outreach').update({ status: 'cancelled' })
    .eq('tenant_id', ctx.tenant.id).eq('id', id).in('status', ['queued', 'invite_pending', 'message_scheduled']);
  if (error) return { error: error.message };
  revalidatePath(`/t/${slug}`, 'layout');
  return { ok: true };
}

/** Kollar direkt om en väntande förfrågan har accepterats (annars görs det automatiskt varje vardagsmorgon). */
export async function checkLinkedInOutreach(slug: string, id: string) {
  const ctx = await getTenantContext(slug);
  const li = await getLinkup(ctx.tenant.id);
  if (!li) return { error: NOT_CONNECTED };
  const db = createAdminClient();
  const { data: o } = await db.from('linkedin_outreach').select('id, status, profile_url, message, delay_days').eq('tenant_id', ctx.tenant.id).eq('id', id).maybeSingle();
  if (!o || o.status !== 'invite_pending') return { error: 'Nothing to check.' };
  const now = new Date();
  try {
    const { connected } = await li.getProfile(o.profile_url);
    if (!connected) {
      await db.from('linkedin_outreach').update({ last_checked_at: now.toISOString() }).eq('id', o.id);
      return { ok: connected === null ? 'LinkupAPI did not say whether you are connected – will check again in a few hours.' : 'Not accepted yet.' };
    }
    const at = linkedInSendTime(o.delay_days ?? 1, now);
    await db.from('linkedin_outreach').update(o.message
      ? { status: 'message_scheduled', connected_at: now.toISOString(), last_checked_at: now.toISOString(), message_send_at: at.toISOString() }
      : { status: 'connected', connected_at: now.toISOString(), last_checked_at: now.toISOString() }).eq('id', o.id);
    revalidatePath(`/t/${slug}`, 'layout');
    return { ok: o.message ? `Accepted! The message is scheduled for ${swedishTime(skipDaysOff(at, (await getSendingSettings(ctx.tenant.id)).email.off))} (Swedish time).` : 'Accepted!' };
  } catch (e) {
    await li.fail(e);
    return { error: String((e as any)?.message ?? e) };
  }
}

/** AI skriver kontaktförfrågans notering och uppföljningsmeddelandet. */
export async function draftLinkedInTexts(slug: string, contactId: string, language?: string, opts: { reuseResearch?: boolean } = {}) {
  const ctx = await getTenantContext(slug);
  const ai = await getAi(ctx.tenant.id);
  if (!ai) return { error: 'No AI is connected. Connect ChatGPT or Claude under Settings.' };
  const p = await contactFor(ctx.tenant.id, contactId);
  if (!p) return { error: 'Contact not found.' };
  const db = createAdminClient();
  const [{ data: evs }, background, defaults, rules, { data: me }] = await Promise.all([
    db.from('events').select('title, summary, occurred_at, contact_id').eq('tenant_id', ctx.tenant.id).eq('company_id', p.company_id).neq('status', 'dismissed').order('occurred_at', { ascending: false }).limit(6),
    contextPrompt(ctx.tenant.id, ctx.tenant.name),
    getEmailDefaults(ctx.tenant.id),
    getEmailInstructions(ctx.tenant.id, { contactId }),
    db.from('memberships').select('full_name').eq('tenant_id', ctx.tenant.id).ilike('email', ctx.email).maybeSingle(),
  ]);
  // Researchen mot alla kopplade system: återanvänd om den är färsk, annars kör den nu.
  const research = p.company_id ? await ensureBrief(ctx.tenant.id, p.company_id, ctx.email, { reuseAny: opts.reuseResearch }) : { brief: null, ran: false as const };
  const researchText = briefPrompt(research.brief, p.companies?.name ?? 'the company');
  const lang = language || defaults.language;
  const signer = (me?.full_name as string | null)?.trim()?.split(' ')[0] || '';
  const signals = (evs ?? []).map((e) => `- ${e.title}${e.summary ? ` (${String(e.summary).slice(0, 300)})` : ''}, ${String(e.occurred_at).slice(0, 10)}${e.contact_id === p.id ? ' [about this person]' : ''}`).join('\n');
  const prompt = `${background}Write LinkedIn outreach in ${lang} from a sales rep at ${ctx.tenant.name} to ${p.full_name}${p.title ? `, ${p.title}` : ''} at ${p.companies?.name ?? 'their company'}.
${researchText}Recent events at the company:
${signals || '- (none)'}
1) "note": a connection request note, max 250 characters, personal, refers naturally to the most relevant event, no pitch, no links.
2) "message": the first message after they accept, max 90 words, conversational, gives a reason to talk and ends with a light question. No sales jargon, no invented facts.${signer ? ` Sign with ${signer}.` : ''}
${instructionsPrompt(rules, p.full_name)}Reply ONLY with JSON: {"note": "...", "message": "..."}`;
  try {
    const out = await ai.complete(prompt, 700);
    const j = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1));
    const b = research.brief;
    return { note: String(j.note ?? '').slice(0, 300), message: String(j.message ?? ''),
      research: b ? { used: true, ran: research.ran, companyId: p.company_id, at: b.created_at, verdict: b.verdict, headline: b.content.headline, brief: research.ran ? b : null } : { used: false, ran: false, error: (research as any).error ?? null } };
  } catch (e: any) {
    return { error: 'The AI did not return usable texts: ' + String(e?.message ?? e).slice(0, 200) };
  }
}
