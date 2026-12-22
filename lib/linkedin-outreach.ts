import { track, trackError, trackWarning } from '@/lib/tenant-jobs';
import 'server-only';
import { blockedReason } from './blocklist';
import { getLinkup } from './linkup';
import { createAdminClient } from './supabase/admin';
import { linkedInSendTime, skipDaysOff } from './work-hours';
import { getLinkedInSettings, inWindow } from './linkedin-queue';
import { emailSentTo, getSendingSettings, sendingStop } from './sending-settings';

/**
 * Körs av cron var 15:e minut: 1) kollar om väntande kontaktförfrågningar har accepterats och schemalägger
 * meddelandet X dagar efter, 2) skickar meddelanden som är förfallna – dygnet runt (om kunden inte valt annat), men aldrig på stoppdagar.
 */
export async function processLinkedInOutreach(deadline: number) {
  const db = createAdminClient();
  const res = { checked: 0, accepted: 0, sent: 0, failed: 0, expired: 0 };
  const now = new Date();
  // Kolla om connect-förfrågan accepterats högst var 4:e timme per person (jobbet körs var 15:e minut).
  const recheck = new Date(Date.now() - 4 * 3600_000).toISOString();

  const { data: pending } = await db.from('linkedin_outreach').select('*').eq('status', 'invite_pending')
    .or(`last_checked_at.is.null,last_checked_at.lt.${recheck}`).order('last_checked_at', { ascending: true, nullsFirst: true }).limit(60);
  const clients = new Map<string, Awaited<ReturnType<typeof getLinkup>>>();
  const client = async (t: string) => { if (!clients.has(t)) clients.set(t, await getLinkup(t)); return clients.get(t); };

  for (const o of pending ?? []) {
    if (Date.now() > deadline) break;
    if (o.invited_at && Date.now() - new Date(o.invited_at).getTime() > 30 * 86_400_000) {
      await db.from('linkedin_outreach').update({ status: 'expired', last_checked_at: now.toISOString() }).eq('id', o.id); res.expired++; track(o.tenant_id, 'linkedin_expired'); continue;
    }
    const li = await client(o.tenant_id);
    if (!li) continue;
    try {
      const p = await li.getProfile(o.profile_url);
      res.checked++;
      track(o.tenant_id, 'linkedin_checked');
      if (p.connected) {
        res.accepted++;
        track(o.tenant_id, 'linkedin_accepted');
        await db.from('linkedin_outreach').update(o.message
          ? { status: 'message_scheduled', connected_at: now.toISOString(), last_checked_at: now.toISOString(), message_send_at: linkedInSendTime(o.delay_days ?? 1, now).toISOString() }
          : { status: 'connected', connected_at: now.toISOString(), last_checked_at: now.toISOString() }).eq('id', o.id);
      } else {
        await db.from('linkedin_outreach').update({ last_checked_at: now.toISOString(), error: null }).eq('id', o.id);
      }
    } catch (e: any) {
      await db.from('linkedin_outreach').update({ last_checked_at: now.toISOString(), error: String(e?.message ?? e).slice(0, 300) }).eq('id', o.id);
      trackWarning(o.tenant_id, `LinkedIn check failed: ${String(e?.message ?? e)}`);
    }
  }

  {
    const { data: due } = await db.from('linkedin_outreach').select('*').eq('status', 'message_scheduled').lte('message_send_at', now.toISOString()).order('message_send_at').limit(60);
    const holdCache = new Map<string, { stop: boolean; off?: Record<string, string> }>();
    const held = async (t: string, sendAt: string) => {
      // Paus för alla utskick, stoppdag eller (om kunden valt det) utanför LinkedIn-fönstret: meddelandet väntar.
      if (!holdCache.has(t)) {
        const [g, s] = await Promise.all([getSendingSettings(t), getLinkedInSettings(t)]);
        holdCache.set(t, { stop: Boolean(sendingStop(g)) || (s.followups_in_window && (s.paused || !inWindow(s))), off: g.email.off });
      }
      const h = holdCache.get(t)!;
      // Skulle ha gått på en stoppdag: samma klockslag första tillåtna dagen, inte vid midnatt.
      return h.stop || skipDaysOff(new Date(sendAt), h.off) > new Date();
    };
    for (const o of due ?? []) {
      if (Date.now() > deadline) break;
      if (await held(o.tenant_id, o.message_send_at)) continue;
      const { data: locked } = await db.from('linkedin_outreach').update({ status: 'sending', attempts: (o.attempts ?? 0) + 1 }).eq('id', o.id).eq('status', 'message_scheduled').select('id').maybeSingle();
      if (!locked) continue;
      const blocked = o.contact_id ? await blockedReason(o.tenant_id, o.contact_id) : null;
      if (blocked) {
        await db.from('linkedin_outreach').update({ status: 'failed', error: `Not sent – the person is on the do-not-contact list: ${blocked}`.slice(0, 300) }).eq('id', o.id);
        res.failed++;
        track(o.tenant_id, 'linkedin_blocked');
        continue;
      }
      const li = await client(o.tenant_id);
      try {
        if (!li) throw new Error('LinkupAPI is not connected.');
        // Hänvisar meddelandet till mejlet men inget mejl har gått ut: skicka reservversionen.
        const text = o.message_no_email && !(await emailSentTo(o.tenant_id, o.contact_id)) ? o.message_no_email : o.message;
        await li.sendMessage(o.profile_url, text);
        await db.from('linkedin_outreach').update({ status: 'message_sent', message_sent_at: new Date().toISOString(), error: null }).eq('id', o.id);
        res.sent++;
        track(o.tenant_id, 'linkedin_sent');
      } catch (e: any) {
        const giveUp = (o.attempts ?? 0) + 1 >= 3;
        await db.from('linkedin_outreach').update({ status: giveUp ? 'failed' : 'message_scheduled', error: String(e?.message ?? e).slice(0, 300) }).eq('id', o.id);
        if (giveUp) { res.failed++; track(o.tenant_id, 'linkedin_failed'); trackError(o.tenant_id, `LinkedIn message failed after 3 attempts: ${String(e?.message ?? e)}`); }
        else trackWarning(o.tenant_id, `LinkedIn message will be retried: ${String(e?.message ?? e)}`);
      }
    }
  }
  return res;
}
