'use server';

import { revalidatePath } from 'next/cache';
import { getAi } from '@/lib/ai';
import { getTenantContext } from '@/lib/auth';
import { blockedReason } from '@/lib/blocklist';
import { contextPrompt, getEmailGuide } from '@/lib/context';
import { getEmailDefaults, getEmailInstructions, instructionsPrompt } from '@/lib/email-settings';
import { getLinkup } from '@/lib/linkup';
import { briefPrompt, ensureBrief } from '@/lib/precontact';
import { emailSentTo, getSendingSettings } from '@/lib/sending-settings';
import { createAdminClient } from '@/lib/supabase/admin';
import { sendDraftEmail } from '../actions';

export type Drafts = {
  email: { subject: string; body: string } | null;
  linkedin: { note: string; message: string; noteNoEmail: string; messageNoEmail: string; refersToEmail: boolean } | null;
};
export type Prepared = Drafts & {
  research: { headline: string; verdict: 'go' | 'caution' | 'stop'; at: string; ran: boolean } | null;
  researchError?: string | null;
  mode: 'sequence' | 'separate'; linkedinAfterDays: number; emailAlreadySent: boolean;
  liConnected: boolean;
  /** Ändras vid varje synk så att texterna och källorna byts ut. */
  preparedAt: string;
  toEmail: string | null;
};

async function person(tenantId: string, contactId: string) {
  const { data } = await createAdminClient().from('contacts')
    .select('id, full_name, title, email, linkedin_url, email_language, company_id, companies(id, name, industry, country, description)')
    .eq('tenant_id', tenantId).eq('id', contactId).maybeSingle();
  return data as any;
}

/**
 * "Synk": hämtar bakomliggande data (research mot CRM, mejl, LinkedIn, webb – återanvänds om den är färsk)
 * och föreslår mejl och LinkedIn-texter som tar hänsyn till varandra enligt kundens regler.
 */
export async function prepareOutreach(slug: string, contactId: string): Promise<Prepared | { error: string }> {
  const ctx = await getTenantContext(slug);
  const ai = await getAi(ctx.tenant.id);
  if (!ai) return { error: 'No AI is connected. Connect ChatGPT or Claude under Settings.' };
  const p = await person(ctx.tenant.id, contactId);
  if (!p) return { error: 'Contact not found.' };
  const blocked = await blockedReason(ctx.tenant.id, p.id);
  if (blocked) return { error: `${p.full_name} is on the do-not-contact list: ${blocked}` };
  const db = createAdminClient();
  const [rules, li, defaults, saved, guide, background, { data: evs }, { data: me }, sentBefore] = await Promise.all([
    getSendingSettings(ctx.tenant.id), getLinkup(ctx.tenant.id), getEmailDefaults(ctx.tenant.id),
    getEmailInstructions(ctx.tenant.id, { contactId }), getEmailGuide(ctx.tenant.id), contextPrompt(ctx.tenant.id, ctx.tenant.name),
    db.from('events').select('title, summary, occurred_at, contact_id').eq('tenant_id', ctx.tenant.id).eq('company_id', p.company_id).neq('status', 'dismissed').order('occurred_at', { ascending: false }).limit(6),
    db.from('memberships').select('full_name').eq('tenant_id', ctx.tenant.id).ilike('email', ctx.email).maybeSingle(),
    emailSentTo(ctx.tenant.id, p.id),
  ]);
  const research = await ensureBrief(ctx.tenant.id, p.company_id, ctx.email);
  const wantEmail = Boolean(p.email);
  const wantLi = Boolean(p.linkedin_url && li);
  if (!wantEmail && !wantLi) return { error: `${p.full_name} has neither an email address nor a LinkedIn profile${p.linkedin_url && !li ? ' (LinkupAPI is not connected)' : ''}.` };
  let liConnected = false;
  if (wantLi) { try { liConnected = Boolean((await li!.getProfile(p.linkedin_url)).connected); } catch { /* okänt – behandla som ej kontakt */ } }

  const lang = p.email_language || defaults.language;
  const signer = (me?.full_name as string | null)?.trim() || null;
  const co = p.companies ?? {};
  const signals = (evs ?? []).map((e) => `- ${e.title}${e.summary ? ` (${String(e.summary).slice(0, 300)})` : ''}, ${String(e.occurred_at).slice(0, 10)}${e.contact_id === p.id ? ' [about this person]' : ''}`).join('\n');
  const order = rules.queue.mode === 'sequence' && wantEmail && wantLi
    ? `They go out as ONE SEQUENCE: the email first, then the LinkedIn ${liConnected ? 'message' : 'connection request'} about ${rules.queue.linkedinAfterDays} day(s) later.`
    : 'The email and the LinkedIn outreach are sent SEPARATELY, in any order – the person may receive either one first.';
  const rulesText = instructionsPrompt(saved, p.full_name);
  const prompt = `${background}${guide.content.trim() ? `EMAIL INSTRUCTIONS from ${ctx.tenant.name}:\n${guide.content.trim().slice(0, 6000)}\n\n` : ''}Write first-touch outreach in ${lang} from a sales rep at ${ctx.tenant.name} to ${p.full_name}${p.title ? `, ${p.title}` : ''} at ${co.name ?? 'their company'}${co.industry ? ` (${co.industry})` : ''}.
${co.description ? `About ${co.name}: ${String(co.description).slice(0, 600)}\n` : ''}${briefPrompt(research.brief, co.name ?? 'the company')}Recent events (lead with the most relevant one, preferably one about this person):
${signals || '- (none)'}

CHANNELS: ${[wantEmail && 'email', wantLi && (liConnected ? 'LinkedIn message (already connected)' : 'LinkedIn connection request + a message after they accept')].filter(Boolean).join(' and ')}.
${wantEmail && wantLi ? `${order}
HOW THE CHANNELS RELATE (the team's rules – follow them): ${rules.queue.channelRules}
${sentBefore ? 'An email to this person HAS already been sent earlier.' : 'No email to this person has been sent yet.'}
The LinkedIn texts may only refer to the email if the rules allow it. If a LinkedIn text refers to the email, also write a version without any reference to the email ("note_no_email", "message_no_email") – it is used automatically if the email has not gone out by then. If they do not refer to the email, set those two to "".` : ''}
Style: personal, no sales jargon, no invented facts.${wantEmail ? ' Email: max 90 words, subject max 6 words, ends with a simple question about a short call.' : ''}${wantLi ? ` LinkedIn: ${liConnected ? '"note" = ""' : '"note" = connection note, max 250 characters, no pitch, no links'}; "message" = max 70 words, conversational, light question at the end.` : ''} Sign${signer ? ` as ${signer}` : ' with [Your name]'}.
${rulesText}Reply ONLY with JSON: {${wantEmail ? '"email": {"subject": "...", "body": "..."}, ' : ''}${wantLi ? '"linkedin": {"note": "...", "message": "...", "refers_to_email": true|false, "note_no_email": "...", "message_no_email": "..."}' : ''}}`;
  try {
    const out = await ai.complete(prompt, 1600);
    const j = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1));
    const b = research.brief;
    const l = j.linkedin ?? {};
    const refers = Boolean(l.refers_to_email) && Boolean(String(l.message_no_email ?? '').trim() || String(l.note_no_email ?? '').trim());
    return {
      email: wantEmail && j.email?.body ? { subject: String(j.email.subject ?? ''), body: String(j.email.body) } : null,
      linkedin: wantLi ? {
        note: liConnected ? '' : String(l.note ?? '').slice(0, 300), message: String(l.message ?? ''),
        noteNoEmail: refers && !liConnected ? String(l.note_no_email ?? '').slice(0, 300) : '', messageNoEmail: refers ? String(l.message_no_email ?? '') : '',
        refersToEmail: refers,
      } : null,
      research: b ? { headline: b.content.headline, verdict: b.verdict, at: b.created_at, ran: research.ran } : null,
      researchError: (research as any).error ?? null,
      mode: rules.queue.mode, linkedinAfterDays: rules.queue.linkedinAfterDays, emailAlreadySent: sentBefore, liConnected, preparedAt: new Date().toISOString(), toEmail: p.email ?? null,
    };
  } catch (e: any) {
    return { error: 'The AI did not return usable texts: ' + String(e?.message ?? e).slice(0, 200) };
  }
}

/**
 * Skickar/köar. Mejlet följer Settings → Sending (går direkt eller köas till tillåten tid).
 * LinkedIn läggs i LinkedIn-kön; i en sekvens väntar den X dagar efter mejlet.
 */
export async function launchOutreach(slug: string, input: {
  contactId: string; channels: ('email' | 'linkedin')[]; mailboxId?: string | null;
  email?: { subject: string; body: string } | null;
  linkedin?: { note: string; message: string; noteNoEmail: string; messageNoEmail: string } | null;
}): Promise<{ ok?: string; error?: string }> {
  const ctx = await getTenantContext(slug);
  const p = await person(ctx.tenant.id, input.contactId);
  if (!p) return { error: 'Contact not found.' };
  const rules = await getSendingSettings(ctx.tenant.id);
  const done: string[] = [];
  const sendEmail = input.channels.includes('email') && input.email;
  const sendLi = input.channels.includes('linkedin') && input.linkedin;
  if (!sendEmail && !sendLi) return { error: 'Nothing to send.' };
  const all = `${input.email?.body ?? ''} ${input.linkedin?.note ?? ''} ${input.linkedin?.message ?? ''} ${input.linkedin?.noteNoEmail ?? ''} ${input.linkedin?.messageNoEmail ?? ''}`;
  if (/\[Your name\]/i.test(all)) return { error: 'Replace [Your name] before sending.' };

  if (sendLi) {
    // Kontrollera LinkedIn först så att mejlet inte går iväg om LinkedIn-delen inte kan köas.
    const l = input.linkedin!;
    if (!p.linkedin_url) return { error: `${p.full_name} has no LinkedIn URL.` };
    if (!l.message.trim()) return { error: 'Write the LinkedIn message.' };
    if (l.note.length > 300 || l.noteNoEmail.length > 300) return { error: 'The connection note can be at most 300 characters.' };
    const { data: open } = await createAdminClient().from('linkedin_outreach').select('id').eq('tenant_id', ctx.tenant.id).eq('contact_id', p.id)
      .in('status', ['queued', 'invite_pending', 'message_scheduled', 'sending']).limit(1).maybeSingle();
    if (open) return { error: `There is already an active LinkedIn outreach to ${p.full_name}.` };
  }
  // LinkedIn räknas från när mejlet faktiskt går ut, även om det väntar över en helg eller stoppdagar.
  let emailAt = Date.now();
  if (sendEmail) {
    const r = await sendDraftEmail(slug, { companyId: p.company_id, contactId: p.id, subject: input.email!.subject, body: input.email!.body, markEmailed: true, mailboxId: input.mailboxId });
    if ('error' in r && r.error) return { error: `Email: ${r.error}` };
    if ((r as any).scheduled) emailAt = Math.max(emailAt, Date.parse((r as any).send_at));
    done.push((r as any).scheduled ? `email scheduled for ${new Date((r as any).send_at).toLocaleString('en-GB', { timeZone: 'Europe/Stockholm', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : 'email sent');
  }
  if (sendLi) {
    const l = input.linkedin!;
    const inSequence = rules.queue.mode === 'sequence' && Boolean(sendEmail);
    const notBefore = inSequence ? new Date(emailAt + rules.queue.linkedinAfterDays * 86_400_000) : null;
    const now = new Date().toISOString();
    const { error } = await createAdminClient().from('linkedin_outreach').insert({
      tenant_id: ctx.tenant.id, company_id: p.company_id, contact_id: p.id, user_email: ctx.email, profile_url: p.linkedin_url,
      status: 'queued', queued_at: now, delay_days: 1, not_before: notBefore?.toISOString() ?? null,
      invite_note: l.note.trim() || null, message: l.message.trim(),
      invite_note_no_email: l.noteNoEmail.trim() || null, message_no_email: l.messageNoEmail.trim() || null,
    });
    if (error) return { error: `${done.length ? `${done.join(', ')} – but ` : ''}LinkedIn: ${error.message}` };
    done.push(notBefore ? `LinkedIn queued for ${rules.queue.linkedinAfterDays} day${rules.queue.linkedinAfterDays === 1 ? '' : 's'} after the email` : 'LinkedIn added to the queue');
  }
  revalidatePath(`/t/${slug}/queue`);
  revalidatePath(`/t/${slug}/linkedin`, 'layout');
  return { ok: `${p.full_name}: ${done.join(' · ')}.` };
}

/** Hoppa över en person i kön (kommer tillbaka efter valt antal dagar). */
export async function skipPerson(slug: string, contactId: string, days = 30): Promise<{ ok?: true; error?: string }> {
  const ctx = await getTenantContext(slug);
  const until = new Date(Date.now() + Math.max(1, Math.min(365, days)) * 86_400_000).toISOString();
  const { error } = await createAdminClient().from('outreach_skips')
    .upsert({ tenant_id: ctx.tenant.id, contact_id: contactId, skipped_by: ctx.email, until, created_at: new Date().toISOString() }, { onConflict: 'tenant_id,contact_id' });
  if (error) return { error: error.message };
  revalidatePath(`/t/${slug}/queue`);
  return { ok: true };
}

export type QueueDetails = {
  person: { name: string; title: string | null; email: string | null; phone: string | null; linkedin: string | null; language: string | null };
  company: { id: string; name: string; domain: string | null; industry: string | null; employees: number | null; country: string | null; description: string | null;
    fitGrade: string | null; fitSummary: string | null; crmUrl: string | null; quarantine: string | null };
  signals: { id: string; title: string; summary: string | null; url: string | null; type: string; source: string; at: string; aboutPerson: boolean; status: string }[];
  brief: { headline: string; verdict: string; at: string; mustKnow: string[]; openers: string[]; watchOut: string[] } | null;
  history: { kind: string; text: string; at: string }[];
};

/** Fullständig information om personen, företaget och signalerna – visas i ett lager i kön. */
export async function queueDetails(slug: string, contactId: string): Promise<QueueDetails | { error: string }> {
  const ctx = await getTenantContext(slug);
  const db = createAdminClient();
  const { data: p } = await db.from('contacts').select('id, full_name, title, email, phone, linkedin_url, email_language, company_id')
    .eq('tenant_id', ctx.tenant.id).eq('id', contactId).maybeSingle();
  if (!p) return { error: 'Contact not found.' };
  const [{ data: c }, { data: evs }, { data: brief }, { data: sends }, { data: li }] = await Promise.all([
    db.from('companies').select('id, name, domain, industry, employees, country, description, fit_grade, fit_summary, crm_url, quarantined_at, quarantine_reason').eq('tenant_id', ctx.tenant.id).eq('id', p.company_id).maybeSingle(),
    db.from('events').select('id, title, summary, url, type, source, occurred_at, contact_id, status').eq('tenant_id', ctx.tenant.id).eq('company_id', p.company_id).order('occurred_at', { ascending: false }).limit(20),
    db.from('company_briefs').select('verdict, content, created_at').eq('tenant_id', ctx.tenant.id).eq('company_id', p.company_id).order('created_at', { ascending: false }).limit(1).maybeSingle(),
    db.from('email_sends').select('subject, sent_at').eq('tenant_id', ctx.tenant.id).eq('contact_id', p.id).order('sent_at', { ascending: false }).limit(5),
    db.from('linkedin_outreach').select('status, created_at').eq('tenant_id', ctx.tenant.id).eq('contact_id', p.id).order('created_at', { ascending: false }).limit(5),
  ]);
  const b = brief?.content as any;
  return {
    person: { name: p.full_name, title: p.title, email: p.email, phone: p.phone, linkedin: p.linkedin_url, language: p.email_language },
    company: { id: p.company_id, name: c?.name ?? '', domain: c?.domain ?? null, industry: c?.industry ?? null, employees: c?.employees ?? null, country: c?.country ?? null,
      description: c?.description ?? null, fitGrade: c?.fit_grade ?? null, fitSummary: c?.fit_summary ?? null, crmUrl: c?.crm_url ?? null,
      quarantine: c?.quarantined_at ? (c.quarantine_reason || 'In quarantine') : null },
    signals: (evs ?? []).map((e) => ({ id: e.id, title: e.title, summary: e.summary, url: e.url, type: e.type, source: e.source, at: e.occurred_at, aboutPerson: e.contact_id === p.id, status: e.status })),
    brief: brief ? { headline: b?.headline ?? '', verdict: brief.verdict, at: brief.created_at, mustKnow: (b?.must_know ?? []).slice(0, 6), openers: (b?.openers ?? []).slice(0, 3), watchOut: (b?.watch_out ?? []).slice(0, 4) } : null,
    history: [
      ...(sends ?? []).map((s) => ({ kind: 'Email sent', text: s.subject ?? '', at: s.sent_at })),
      ...(li ?? []).map((o) => ({ kind: 'LinkedIn', text: String(o.status).replace(/_/g, ' '), at: o.created_at })),
    ].sort((x, y) => y.at.localeCompare(x.at)),
  };
}
