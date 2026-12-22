'use server';

import { blockedReason } from '@/lib/blocklist';

import { briefPrompt, ensureBrief } from '@/lib/precontact';

import { revalidatePath } from 'next/cache';
import { getAi } from '@/lib/ai';
import { cleanDays, cleanLanguage, cleanSteps } from '@/lib/email-prefs';
import { getEmailDefaults, getEmailInstructions, instructionsPrompt } from '@/lib/email-settings';
import { distillInstruction, enforceRules } from '@/lib/email-learning';
import { sendMail } from '@/lib/mailbox';
import { sendAtForDay } from '@/lib/scheduled';
import { isWorkingTime, nextSendTime, sequenceTimes } from '@/lib/work-hours';
import { emailQuotaBlock, getSendingSettings } from '@/lib/sending-settings';
import { getTenantContext } from '@/lib/auth';
import { contextPrompt, getEmailGuide } from '@/lib/context';
import { ensureCompanyInCrm, logActivityToCrm } from '@/lib/crm';
import { createAdminClient } from '@/lib/supabase/admin';
import { sendSignalToSlack } from '@/lib/slack';
import { siteOrigin } from '@/lib/env';
import { headers } from 'next/headers';

const ALLOWED = ['new', 'handled', 'emailed', 'called', 'snoozed', 'dismissed'] as const;

export async function setEventStatus(slug: string, eventId: string, status: string) {
  if (!(ALLOWED as readonly string[]).includes(status)) return { error: 'Invalid status' };
  const ctx = await getTenantContext(slug);
  const now = new Date();
  const { error } = await ctx.supabase
    .from('events')
    .update({
      status,
      handled_at: status === 'new' ? null : now.toISOString(),
      snoozed_until: status === 'snoozed' ? new Date(now.getTime() + 7 * 86_400_000).toISOString() : null,
    })
    .eq('id', eventId)
    .eq('tenant_id', ctx.tenant.id);
  if (error) return { error: error.message };

  let crm_logged = false, crm_error: string | null = null;
  if (status === 'emailed' || status === 'called') {
    try { crm_logged = (await logActivityToCrm(ctx.tenant.id, eventId, status, ctx.email)).logged; }
    catch (e: any) { crm_error = String(e?.message ?? e).slice(0, 300); }
  }
  await ctx.supabase.from('event_actions').insert({ tenant_id: ctx.tenant.id, event_id: eventId, user_email: ctx.email, action: status, crm_logged, crm_error });
  revalidatePath(`/t/${slug}`);
  return { ok: true, crm_logged, crm_error };
}

/** Markerar hela opportunityn (alla aktiva signaler för bolaget) som hanterad. */
export async function setCompanyHandled(slug: string, companyId: string, eventIds: string[]) {
  const ctx = await getTenantContext(slug);
  const ids = eventIds.filter((x) => typeof x === 'string').slice(0, 500);
  if (!ids.length) return { ok: true, count: 0 };
  const now = new Date().toISOString();
  const { data, error } = await ctx.supabase.from('events').update({ status: 'handled', handled_at: now, snoozed_until: null })
    .eq('tenant_id', ctx.tenant.id).eq('company_id', companyId).in('id', ids).select('id');
  if (error) return { error: error.message };
  const done = (data ?? []).map((r) => r.id as string);
  if (done.length) await ctx.supabase.from('event_actions').insert(done.map((id) => ({ tenant_id: ctx.tenant.id, event_id: id, user_email: ctx.email, action: 'handled' })));
  revalidatePath(`/t/${slug}`);
  return { ok: true, count: done.length };
}

export async function openInCrm(slug: string, companyId: string) {
  const ctx = await getTenantContext(slug);
  try {
    const res = await ensureCompanyInCrm(ctx.tenant.id, companyId);
    revalidatePath(`/t/${slug}`);
    return { url: res.url };
  } catch (e: any) {
    return { error: String(e?.message ?? e) };
  }
}

export type DraftedEmail = { step: number; send_after_days: number; subject: string; body: string };

export async function draftEmail(slug: string, companyId: string, opts: {
  contactId?: string | null; language?: string; steps?: number; daysBetween?: number; remember?: boolean;
  instruction?: string; saveInstruction?: 'none' | 'customer' | 'person'; previous?: DraftedEmail[];
} = {}) {
  const ctx = await getTenantContext(slug);
  const ai = await getAi(ctx.tenant.id);
  if (!ai) return { error: 'No AI is connected. Connect ChatGPT or Claude under Settings.' };
  const db = createAdminClient();
  const { data: c } = await db.from('companies')
    .select('name, domain, industry, country, description, contacts(id, full_name, title, email, email_language, email_sequence_steps), events(title, summary, type, occurred_at, status, contact_id)')
    .eq('tenant_id', ctx.tenant.id).eq('id', companyId).single();
  if (!c) return { error: 'Company not found.' };
  const contacts = (c.contacts ?? []) as any[];
  const contact = (opts.contactId ? contacts.find((p) => p.id === opts.contactId) : null) ?? null;
  if (opts.contactId && !contact) return { error: 'Contact not found.' };
  // Inga mejl skrivs utan en mottagare med e-postadress.
  if (!contact) return { error: 'Choose a person with an email address first – no email is written without a recipient.' };
  if (!contact.email) return { error: `${contact.full_name} has no email address – add one (by hand or with Clay) before writing an email.` };

  const defaults = await getEmailDefaults(ctx.tenant.id);
  const language = cleanLanguage(opts.language) ?? contact?.email_language ?? defaults.language;
  const steps = cleanSteps(opts.steps) ?? contact?.email_sequence_steps ?? defaults.steps;
  const daysBetween = cleanDays(opts.daysBetween) ?? defaults.daysBetween;
  const instruction = String(opts.instruction ?? '').trim().slice(0, 1000);
  let savedInstruction = false;
  let savedRule: string | null = null;
  let duplicateRule = false;
  if (instruction && (opts.saveInstruction === 'customer' || (opts.saveInstruction === 'person' && contact))) {
    // Gör om ändringen till en varaktig regel (konkret, generell) och städa bort regler den ersätter.
    const scopeId = opts.saveInstruction === 'person' ? contact.id : null;
    const existing = (await getEmailInstructions(ctx.tenant.id, { contactId: scopeId })).filter((i) => (i.contact_id ?? null) === scopeId);
    const d = await distillInstruction(ai, instruction, existing, opts.previous ?? []);
    if (d.status === 'duplicate') { savedInstruction = true; duplicateRule = true; savedRule = d.rule; }
    else {
      const { error } = await createAdminClient().from('email_instructions').insert({
        tenant_id: ctx.tenant.id, contact_id: scopeId, instruction: d.rule, created_by: ctx.email,
      });
      savedInstruction = !error;
      savedRule = d.rule;
      if (!error && d.replaces.length) await createAdminClient().from('email_instructions').delete().eq('tenant_id', ctx.tenant.id).in('id', d.replaces);
    }
  }
  const [saved, guide, { data: me }] = await Promise.all([
    getEmailInstructions(ctx.tenant.id, { contactId: contact?.id }), getEmailGuide(ctx.tenant.id),
    createAdminClient().from('memberships').select('full_name').eq('tenant_id', ctx.tenant.id).ilike('email', ctx.email).maybeSingle(),
  ]);
  const signer = (me?.full_name as string | null)?.trim() || null;
  const rulesText = instructionsPrompt(saved, contact?.full_name);
  const guidePrompt = guide.content.trim() ? `EMAIL INSTRUCTIONS from ${ctx.tenant.name} – follow them for tone, structure and wording (the writing instructions below may refine them):\n${guide.content.trim().slice(0, 8000)}\n\n` : '';
  if (opts.remember && contact) {
    await ctx.supabase.from('contacts').update({ email_language: language, email_sequence_steps: steps }).eq('id', contact.id).eq('tenant_id', ctx.tenant.id);
  }

  const evs = ((c.events ?? []) as any[]).filter((e) => e.status !== 'dismissed').sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));
  const personal = contact ? evs.filter((e) => e.contact_id === contact.id) : [];
  const signals = [...personal, ...evs.filter((e) => !personal.includes(e))].slice(0, 6)
    .map((e) => `- ${e.title}${e.summary ? ` (${e.summary})` : ''}, ${e.occurred_at.slice(0, 10)}${contact && e.contact_id === contact.id ? ' [about this person]' : ''}`).join('\n');
  // Researchen mot alla kopplade system: återanvänd om den är färsk (eller om vi bara reviderar), annars kör den nu.
  const [background, research] = await Promise.all([
    contextPrompt(ctx.tenant.id, ctx.tenant.name),
    ensureBrief(ctx.tenant.id, companyId, ctx.email, { reuseAny: Boolean(instruction || (opts.previous ?? []).length) }),
  ]);
  const researchText = briefPrompt(research.brief, c.name);
  const to = contact ? `${contact.full_name}${contact.title ? `, ${contact.title}` : ''}` : 'the right person';
  const prev = (opts.previous ?? []).filter((e) => e?.body).slice(0, 6);
  const revise = instruction || prev.length
    ? `\nCURRENT DRAFT${prev.length > 1 ? 'S' : ''} (revise these rather than starting over${instruction ? '' : ', keep what works'}):\n${JSON.stringify(prev.map((e) => ({ step: e.step, subject: e.subject, body: e.body })))}\n${instruction ? `CHANGE REQUESTED NOW (most important): ${instruction}\n` : ''}`
    : '';
  const prompt = `${background}${guidePrompt}Write a sales email sequence of exactly ${steps} email${steps > 1 ? 's' : ''} in ${language} from a sales rep at ${ctx.tenant.name} to ${to} at ${c.name}${c.industry ? ` (${c.industry})` : ''}${c.country ? `, ${c.country}` : ''}.
${c.description ? `About ${c.name}: ${c.description}\n` : ''}${researchText}Recent events at the company (the first email should naturally mention the most relevant one, preferably one about this person):
${signals || '- (no signals)'}
Default style (use only where the email instructions and the saved writing rules below say nothing else): max 90 words per email, personal, no sales jargon, email 1 ends with a simple question about a short call. ${steps > 1 ? 'Each follow-up adds a new angle or value (e.g. a relevant proof point from the background), is shorter than the previous one, and does not just repeat "following up". The last email is a polite break-up email.' : ''}
Always: write everything (subjects and bodies) in ${language}, no invented facts, sign every email as ${signer ?? '[Your name]'}.
Follow-ups are sent ${daysBetween} day${daysBetween > 1 ? 's' : ''} apart.${revise}
${rulesText ? `\n${rulesText.replace('WRITING INSTRUCTIONS saved by the team from earlier feedback – always follow them (if two conflict, the later one wins):', 'MANDATORY WRITING RULES saved by the team from earlier feedback – they override the default style above and must ALL be followed in every email (if two conflict, the later one wins):')}` : ''}Reply ONLY with a JSON array, no other text: [{"step": 1, "subject": "...", "body": "..."}${steps > 1 ? ', ...' : ''}].`;
  try {
    const out = await ai.complete(prompt, 900 + steps * 450);
    const json = out.slice(out.indexOf('['), out.lastIndexOf(']') + 1);
    const emails = (JSON.parse(json) as DraftedEmail[])
      .filter((e) => e && e.body)
      .slice(0, steps)
      .map((e, i) => ({ step: i + 1, send_after_days: i * daysBetween, subject: String(e.subject ?? ''), body: String(e.body) }));
    if (!emails.length) throw new Error('empty answer');
    // Andra passet: säkerställ att alla sparade regler faktiskt följs.
    const checked = rulesText ? await enforceRules(ai, emails, rulesText, language) : emails;
    return { emails: checked, language, steps, daysBetween, provider: ai.label, remembered: Boolean(opts.remember && contact), savedInstruction, savedRule, duplicateRule, rulesApplied: saved.length, research: { ...researchInfo(research), companyId } };
  } catch (e: any) {
    return { error: 'The AI service did not return a usable sequence: ' + (e?.message ?? e) };
  }
}

/** Skickar ett mejl från användarens anslutna konto till en kontakt och loggar det. */
export async function sendDraftEmail(slug: string, input: { companyId: string; contactId: string; subject: string; body: string; markEmailed?: boolean; mailboxId?: string | null }) {
  const ctx = await getTenantContext(slug);
  const subject = input.subject.trim(), body = input.body.trim();
  if (!subject || !body) return { error: 'The email needs a subject and a body.' };
  if (/\[Your name\]/i.test(body)) return { error: 'Replace [Your name] with your name before sending.' };
  const db = createAdminClient();
  const { data: p } = await db.from('contacts').select('id, full_name, email, company_id')
    .eq('tenant_id', ctx.tenant.id).eq('id', input.contactId).eq('company_id', input.companyId).maybeSingle();
  if (!p) return { error: 'Contact not found.' };
  const blocked = await blockedReason(ctx.tenant.id, p.id);
  if (blocked) return { error: `${p.full_name} is on the do-not-contact list: ${blocked}` };
  if (!p.email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(p.email)) return { error: `${p.full_name} has no valid email address.` };
  // Kundens utskicksregler (Settings → Sending): utanför tiderna, vid paus eller nått dygnstak köas mejlet i stället.
  const rules = await getSendingSettings(ctx.tenant.id);
  const hold = rules.paused || !isWorkingTime(new Date(), rules.email) || Boolean(await emailQuotaBlock(ctx.tenant.id, ctx.email, rules));
  if (hold) {
    const q = await queueEmail(ctx.tenant.id, ctx.email, { ...input, subject, body }, p, nextSendTime(new Date(), rules.email).toISOString(), 1);
    if ('error' in q) return { error: q.error };
    if (input.markEmailed) await markLatestEmailed(slug, ctx.tenant.id, input.companyId, p.id);
    revalidatePath(`/t/${slug}`, 'layout');
    return { ok: true, to: p.email, scheduled: true, send_at: q.send_at, marked: input.markEmailed ? 1 : 0 };
  }
  let sent;
  try { sent = await sendMail(ctx.email, { to: p.email, toName: p.full_name, subject, body }, input.mailboxId); }
  catch (e: any) { return { error: String(e?.message ?? e) }; }
  await db.from('email_sends').insert({
    tenant_id: ctx.tenant.id, user_email: ctx.email, company_id: input.companyId, contact_id: p.id,
    to_email: p.email, from_address: sent.from, subject, provider: sent.provider, provider_message_id: sent.id || null,
  });
  const marked = input.markEmailed ? await markLatestEmailed(slug, ctx.tenant.id, input.companyId, p.id) : 0;
  revalidatePath(`/t/${slug}`);
  return { ok: true, to: p.email, from: sent.from, marked, scheduled: false };
}

async function markLatestEmailed(slug: string, tenantId: string, companyId: string, contactId: string) {
  const { data: evs } = await createAdminClient().from('events').select('id, contact_id, status')
    .eq('tenant_id', tenantId).eq('company_id', companyId).in('status', ['new', 'seen']).order('occurred_at', { ascending: false }).limit(20);
  const target = (evs ?? []).find((e) => e.contact_id === contactId) ?? (evs ?? [])[0];
  if (!target) return 0;
  const r = await setEventStatus(slug, target.id, 'emailed');
  return 'error' in r && r.error ? 0 : 1;
}

/** Lägger ett mejl i utskickskön (scheduled_emails) med användarens valda eller förvalda brevlåda. */
async function queueEmail(tenantId: string, userEmail: string, input: MailInput, p: { id: string; full_name: string; email: string | null }, send_at: string, step: number | null) {
  const db = createAdminClient();
  const { data: boxes } = await db.from('user_mailboxes').select('id, is_default').eq('user_email', userEmail.toLowerCase());
  const mailboxId = input.mailboxId && (boxes ?? []).some((b) => b.id === input.mailboxId) ? input.mailboxId : (boxes ?? []).find((b) => b.is_default)?.id ?? boxes?.[0]?.id;
  if (!mailboxId) return { error: 'Connect a mailbox under "My mailbox" before sending emails.' };
  const { data, error } = await db.from('scheduled_emails').insert({
    tenant_id: tenantId, user_email: userEmail, mailbox_id: mailboxId, company_id: input.companyId, contact_id: p.id,
    to_email: p.email, to_name: p.full_name, subject: input.subject.trim(), body: input.body.trim(), step, send_at,
  }).select('id, send_at').single();
  if (error) return { error: error.message };
  return { id: data.id as string, send_at: data.send_at as string };
}

export async function deleteEmailInstruction(slug: string, id: string) {
  const ctx = await getTenantContext(slug);
  const { error } = await ctx.supabase.from('email_instructions').delete().eq('id', id).eq('tenant_id', ctx.tenant.id);
  if (error) return { error: error.message };
  revalidatePath(`/t/${slug}`, 'layout');
  return { ok: true };
}

type MailInput = { companyId: string; contactId: string; subject: string; body: string; mailboxId?: string | null };

async function validRecipient(tenantId: string, input: MailInput) {
  const subject = input.subject.trim(), body = input.body.trim();
  if (!subject || !body) return { error: 'The email needs a subject and a body.' } as const;
  if (/\[Your name\]/i.test(body)) return { error: 'Replace [Your name] with your name before sending.' } as const;
  const { data: p } = await createAdminClient().from('contacts').select('id, full_name, email')
    .eq('tenant_id', tenantId).eq('id', input.contactId).eq('company_id', input.companyId).maybeSingle();
  if (!p) return { error: 'Contact not found.' } as const;
  const blocked = await blockedReason(tenantId, input.contactId);
  if (blocked) return { error: `${p.full_name} is on the do-not-contact list: ${blocked}` } as const;
  if (!p.email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(p.email)) return { error: `${p.full_name} has no valid email address.` } as const;
  return { p, subject, body } as const;
}

/** Schemalägger ett mejl till dag N kl 08:30 svensk tid (räknat från första mejlets utskick), aldrig på helg. */
export async function scheduleDraftEmail(slug: string, input: MailInput & { days: number; step?: number; baseAt?: string; at?: string }) {
  const ctx = await getTenantContext(slug);
  const v = await validRecipient(ctx.tenant.id, input);
  if ('error' in v) return { error: v.error };
  const rules = await getSendingSettings(ctx.tenant.id);
  const base = input.baseAt ? new Date(input.baseAt) : nextSendTime(new Date(), rules.email);
  const q = await queueEmail(ctx.tenant.id, ctx.email, input, v.p, input.at ? nextSendTime(new Date(input.at), rules.email).toISOString() : sendAtForDay(Math.max(1, Math.round(input.days)), base, rules.email), input.step ?? null);
  if ('error' in q) return { error: q.error };
  revalidatePath(`/t/${slug}`, 'layout');
  return { ok: true, id: q.id, send_at: q.send_at };
}

/** Skickar mejl 1 nu och schemalägger resten av sekvensen på sina dagar. */
export async function sendSequence(slug: string, input: { companyId: string; contactId: string; mailboxId?: string | null; emails: { step: number; send_after_days: number; subject: string; body: string }[] }) {
  const emails = [...input.emails].sort((a, b) => a.send_after_days - b.send_after_days);
  if (!emails.length) return { error: 'No emails to send.' };
  for (const e of emails) {
    if (/\[Your name\]/i.test(e.body)) return { error: `Replace [Your name] in email ${e.step} before sending.` };
  }
  const [first, ...rest] = emails;
  const r1 = await sendDraftEmail(slug, { companyId: input.companyId, contactId: input.contactId, subject: first.subject, body: first.body, markEmailed: true, mailboxId: input.mailboxId });
  if ('error' in r1 && r1.error) return { error: r1.error };
  const firstAt: string = (r1 as any).scheduled ? (r1 as any).send_at : new Date().toISOString();
  const scheduled: { step: number; send_at: string }[] = [{ step: first.step, send_at: firstAt }];
  const { email: hours } = await getSendingSettings((await getTenantContext(slug)).tenant.id);
  const times = sequenceTimes(rest.map((e) => Math.max(1, e.send_after_days - first.send_after_days)), new Date(firstAt), hours);
  for (const [i, e] of rest.entries()) {
    const r = await scheduleDraftEmail(slug, { companyId: input.companyId, contactId: input.contactId, subject: e.subject, body: e.body, mailboxId: input.mailboxId, days: Math.max(1, e.send_after_days - first.send_after_days), step: e.step, at: times[i].toISOString() });
    if ('error' in r && r.error) return { error: `Email 1 was ${(r1 as any).scheduled ? 'queued' : 'sent'}, but email ${e.step} could not be scheduled: ${r.error}` };
    scheduled.push({ step: e.step, send_at: (r as any).send_at });
  }
  return { ok: true, firstQueued: Boolean((r1 as any).scheduled), scheduled };
}

export async function cancelScheduledEmail(slug: string, id: string) {
  const ctx = await getTenantContext(slug);
  const { error } = await createAdminClient().from('scheduled_emails').update({ status: 'cancelled' })
    .eq('id', id).eq('tenant_id', ctx.tenant.id).eq('status', 'scheduled');
  if (error) return { error: error.message };
  revalidatePath(`/t/${slug}`, 'layout');
  return { ok: true };
}

/** Kort info om researchen som utkastet byggde på, för gränssnittet. */
function researchInfo(r: Awaited<ReturnType<typeof ensureBrief>>) {
  if (!r.brief) return { used: false, ran: false, error: r.error ?? null };
  return { used: true, ran: r.ran, error: r.error ?? null, at: r.brief.created_at, verdict: r.brief.verdict, headline: r.brief.content.headline, brief: r.ran ? r.brief : null };
}

/** Skickar en signal till kundens Slack-kanal (manuellt från desken). */
export async function sendToSlack(slug: string, eventId: string): Promise<{ ok?: true; error?: string }> {
  const ctx = await getTenantContext(slug);
  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'localhost:3000';
  const proto = h.get('x-forwarded-proto') ?? 'https';
  const r = await sendSignalToSlack(ctx.tenant.id, eventId, siteOrigin(`${proto}://${host}`));
  return 'error' in r && r.error ? { error: r.error } : { ok: true };
}
