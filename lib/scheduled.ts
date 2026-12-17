import 'server-only';
import { track, trackError, trackWarning } from '@/lib/tenant-jobs';
import { blockedReason } from './blocklist';
import { sendMail } from './mailbox';
import { followUpTime, isWorkingTime, nextSendTime } from './work-hours';
import { createAdminClient } from './supabase/admin';

/** Utskickstiden för uppföljning "dag N": 08:30 svensk tid N dagar efter basen (första mejlets utskick), aldrig på helg. */
export function sendAtForDay(days: number, base = nextSendTime()) {
  return followUpTime(days, base).toISOString();
}

export type ScheduledRow = {
  id: string; contact_id: string | null; company_id: string | null; to_email: string; to_name: string | null; subject: string;
  step: number | null; send_at: string; status: string; error: string | null; sent_at: string | null; user_email: string;
};

/** Skickar alla schemalagda mejl som är förfallna. Anropas av Vercel Cron. */
export async function processDueEmails(limit = 100) {
  // Skicka aldrig utanför arbetstid (mån–fre 08:30–17:00 svensk tid) – det som är förfallet går ut vid nästa körning.
  if (!isWorkingTime()) return { sent: 0, failed: 0, retried: 0, skipped: 'outside_working_hours' };
  const db = createAdminClient();
  const { data: due } = await db.from('scheduled_emails').select('*').eq('status', 'scheduled')
    .lte('send_at', new Date().toISOString()).order('send_at').limit(limit);
  const results = { sent: 0, failed: 0, retried: 0 };
  for (const m of due ?? []) {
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
      await db.from('scheduled_emails').update({ status: 'sent', sent_at: new Date().toISOString(), error: null }).eq('id', m.id);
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
  return results;
}
