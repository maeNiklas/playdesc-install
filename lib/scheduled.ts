import 'server-only';
import { track, trackError, trackWarning } from '@/lib/tenant-jobs';
import { blockedReason } from './blocklist';
import { sendMail } from './mailbox';
import { DEFAULT_HOURS, followUpTime, isWorkingTime, nextSendTime, type SendHours } from './work-hours';
import { emailQuotaBlock, getSendingSettings, swedishDayStart, type SendingSettings } from './sending-settings';
import { createAdminClient } from './supabase/admin';

/** Utskickstiden för uppföljning "dag N": 08:30 svensk tid N dagar efter basen (första mejlets utskick), aldrig på helg. */
export function sendAtForDay(days: number, base?: Date, h: SendHours = DEFAULT_HOURS) {
  return followUpTime(days, base ?? nextSendTime(new Date(), h), h).toISOString();
}

export type ScheduledRow = {
  id: string; contact_id: string | null; company_id: string | null; to_email: string; to_name: string | null; subject: string;
  step: number | null; send_at: string; status: string; error: string | null; sent_at: string | null; user_email: string;
};

/** Skickar alla schemalagda mejl som är förfallna. Anropas av Vercel Cron. */
export async function processDueEmails(limit = 100) {
  // Varje kunds regler (Settings → Sending): paus, dagar/tider och gränser. Det som inte får gå ut nu väntar till nästa körning.
  const db = createAdminClient();
  const settings = new Map<string, SendingSettings>();
  const rules = async (t: string) => { if (!settings.has(t)) settings.set(t, await getSendingSettings(t)); return settings.get(t)!; };
  const { data: due } = await db.from('scheduled_emails').select('*').eq('status', 'scheduled')
    .lte('send_at', new Date().toISOString()).order('send_at').limit(limit);
  const results = { sent: 0, failed: 0, retried: 0, held: 0 };
  const heldSenders = new Set<string>();
  for (const m of due ?? []) {
    const s = await rules(m.tenant_id);
    if (s.paused || !isWorkingTime(new Date(), s.email) || heldSenders.has(`${m.tenant_id}:${m.user_email}`)) { results.held++; continue; }
    if (await emailQuotaBlock(m.tenant_id, m.user_email, s)) { heldSenders.add(`${m.tenant_id}:${m.user_email}`); results.held++; continue; }
    // Uppföljningar som hållits kvar över stoppdagar går ut en per dag, inte alla på en gång till samma person.
    if ((m.step ?? 1) > 1 && m.contact_id) {
      const { count } = await db.from('email_sends').select('id', { count: 'exact', head: true }).eq('tenant_id', m.tenant_id).eq('contact_id', m.contact_id).gte('sent_at', swedishDayStart().toISOString());
      if (count) { results.held++; continue; }
    }
    // Lås raden så att den inte skickas två gånger om cron överlappar.
    const { data: locked } = await db.from('scheduled_emails').update({ status: 'sending', attempts: m.attempts + 1 })
      .eq('id', m.id).eq('status', 'scheduled').select('id').maybeSingle();
    if (!locked) continue;
    const blocked = m.contact_id ? await blockedReason(m.tenant_id, m.contact_id) : null;
    if (blocked) {
      await db.from('scheduled_emails').update({ status: 'failed', error: `Not sent – the person is on the do-not-contact list: ${blocked}`.slice(0, 400) }).eq('id', m.id);
      results.failed++;
      track(m.tenant_id, 'emails_blocked');
      continue;
    }
    try {
      const sent = await sendMail(m.user_email, { to: m.to_email, toName: m.to_name, subject: m.subject, body: m.body }, m.mailbox_id);
      await db.from('scheduled_emails').update({ status: 'sent', sent_at: new Date().toISOString(), error: null, body: '' }).eq('id', m.id);
      await db.from('email_sends').insert({
        tenant_id: m.tenant_id, user_email: m.user_email, company_id: m.company_id, contact_id: m.contact_id,
        to_email: m.to_email, from_address: sent.from, subject: m.subject, provider: sent.provider, provider_message_id: sent.id || null,
      });
      results.sent++;
      track(m.tenant_id, 'emails_sent');
    } catch (e: any) {
      const err = String(e?.message ?? e).slice(0, 400);
      const giveUp = m.attempts + 1 >= 3;
      await db.from('scheduled_emails').update({ status: giveUp ? 'failed' : 'scheduled', error: err }).eq('id', m.id);
      if (giveUp) { results.failed++; track(m.tenant_id, 'emails_failed'); trackError(m.tenant_id, `Email to ${m.to_email} failed after 3 attempts: ${err}`); }
      else { results.retried++; track(m.tenant_id, 'emails_retried'); trackWarning(m.tenant_id, `Email to ${m.to_email} will be retried: ${err}`); }
    }
  }
  const texts = await purgeEmailTexts();
  return { ...results, texts };
}

/** Integritetspolicyn: texten sparas inte efter utskick, och högst 30 dagar för mejl som avbrutits eller misslyckats. */
async function purgeEmailTexts() {
  const db = createAdminClient();
  const old = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const done = await Promise.all([
    db.from('scheduled_emails').update({ body: '' }).eq('status', 'sent').neq('body', ''),
    db.from('scheduled_emails').update({ body: '' }).in('status', ['cancelled', 'failed']).neq('body', '').lt('send_at', old),
  ]);
  // Kontroll: ligger någon skickad text kvar ska jobbet visa fel under System health och larma.
  const { count, error } = await db.from('scheduled_emails').select('id', { count: 'exact', head: true }).eq('status', 'sent').neq('body', '');
  const problem = done.find((d) => d.error)?.error?.message ?? error?.message ?? (count === 0 ? null : `${count ?? 'unknown number of'} sent email texts were not deleted`);
  return problem ? { remaining: count, error: `Deleting email texts: ${problem}` } : { remaining: 0 };
}
