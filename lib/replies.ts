import 'server-only';
import { profileKey } from './linkedin-connections';
import { getLinkup } from './linkup';
import { searchMail } from './mailbox';
import { createAdminClient } from './supabase/admin';

const DAY = 86_400_000;
const addr = (s: string) => (s.match(/[^\s<>"]+@[^\s<>"]+/)?.[0] ?? s).toLowerCase();

/**
 * LinkedIn: konversationer där den andra parten skrev senast och som hör till någon vi nått ut till
 * (efter att vi nådde ut) räknas som svar. list_inbox kostar inga krediter. Högst var 30:e minut per kund.
 */
export async function syncLinkedInReplies(tenantId: string): Promise<number> {
  const db = createAdminClient();
  const { data: integ } = await db.from('tenant_integrations').select('config').eq('tenant_id', tenantId).eq('provider', 'linkupapi').maybeSingle();
  if (!integ) return 0;
  const last = (integ.config as any)?.replySyncAt as string | undefined;
  if (last && Date.now() - Date.parse(last) < 30 * 60_000) return 0;
  const li = await getLinkup(tenantId);
  if (!li?.accountId) return 0;
  const { data: fresh } = await db.from('tenant_integrations').select('config').eq('tenant_id', tenantId).eq('provider', 'linkupapi').maybeSingle();
  await db.from('tenant_integrations').update({ config: { ...((fresh?.config as any) ?? {}), replySyncAt: new Date().toISOString() } }).eq('tenant_id', tenantId).eq('provider', 'linkupapi');

  const { data: outs } = await db.from('linkedin_outreach').select('contact_id, profile_url, created_at')
    .eq('tenant_id', tenantId).in('status', ['invite_pending', 'message_scheduled', 'sending', 'message_sent', 'connected'])
    .gte('created_at', new Date(Date.now() - 120 * DAY).toISOString()).limit(2000);
  if (!outs?.length) return 0;
  const byKey = new Map<string, { contact_id: string | null; at: string }>();
  for (const o of outs) { const k = profileKey(o.profile_url); if (k) byKey.set(k, { contact_id: o.contact_id, at: o.created_at }); }

  const { items } = await li.listInbox({ count: 40 });
  const rows = items.flatMap((c) => {
    const o = byKey.get(profileKey(c.profileUrl) ?? '');
    if (!o || c.fromMe || !c.at || c.at < o.at) return [];
    return [{ tenant_id: tenantId, contact_id: o.contact_id, channel: 'linkedin', source_ref: c.id, replied_at: c.at, snippet: c.text.slice(0, 300) }];
  });
  if (!rows.length) return 0;
  // Ett svar per konversation: första gången vi ser att de svarat.
  const { data } = await db.from('outreach_replies').upsert(rows, { onConflict: 'tenant_id,channel,source_ref', ignoreDuplicates: true }).select('id');
  return data?.length ?? 0;
}

/**
 * Mejl: för mejl skickade de senaste 30 dagarna letar vi i avsändarens anslutna inkorg efter ett mejl
 * från mottagaren efter utskicket. Varje utskick kollas högst var 3:e timme, några per körning.
 */
export async function syncEmailReplies(deadline: number): Promise<{ checked: number; replies: number }> {
  const db = createAdminClient();
  const res = { checked: 0, replies: 0 };
  const stale = new Date(Date.now() - 3 * 3600_000).toISOString();
  const { data: sends } = await db.from('email_sends').select('id, tenant_id, user_email, contact_id, to_email, sent_at')
    .gte('sent_at', new Date(Date.now() - 30 * DAY).toISOString())
    .or(`reply_checked_at.is.null,reply_checked_at.lt.${stale}`).order('reply_checked_at', { ascending: true, nullsFirst: true }).limit(20);
  for (const s of sends ?? []) {
    if (Date.now() > deadline) break;
    await db.from('email_sends').update({ reply_checked_at: new Date().toISOString() }).eq('id', s.id);
    const { count } = await db.from('outreach_replies').select('id', { count: 'exact', head: true })
      .eq('tenant_id', s.tenant_id).eq('channel', 'email').eq('contact_id', s.contact_id ?? '00000000-0000-0000-0000-000000000000').gte('replied_at', s.sent_at);
    if (count) continue;
    res.checked++;
    try {
      const { hits } = await searchMail(s.user_email, { emails: [s.to_email] }, 8);
      const reply = hits.find((h) => addr(h.from) === s.to_email.toLowerCase() && h.date > s.sent_at);
      if (!reply) continue;
      const { data } = await db.from('outreach_replies').upsert({
        tenant_id: s.tenant_id, contact_id: s.contact_id, channel: 'email', source_ref: `${s.id}`,
        replied_at: reply.date, snippet: `${reply.subject} – ${reply.snippet}`.slice(0, 300),
      }, { onConflict: 'tenant_id,channel,source_ref', ignoreDuplicates: true }).select('id');
      res.replies += data?.length ?? 0;
    } catch { /* inkorgen gick inte att läsa – försök igen senare */ }
  }
  return res;
}

/** För cron: LinkedIn-svar för alla kunder med LinkedIn kopplat. */
export async function syncAllReplies(deadline: number) {
  const db = createAdminClient();
  const { data } = await db.from('tenant_integrations').select('tenant_id').eq('provider', 'linkupapi');
  let linkedin = 0;
  for (const r of data ?? []) {
    if (Date.now() > deadline - 15_000) break;
    try { linkedin += await syncLinkedInReplies(r.tenant_id); } catch { /* nästa kund */ }
  }
  const email = await syncEmailReplies(deadline).catch(() => ({ checked: 0, replies: 0 }));
  return { linkedin, email };
}

export type OutreachStats = {
  days: number; signals: number; activated: number; activatedEmail: number; activatedLinkedIn: number;
  replied: number; repliedEmail: number; repliedLinkedIn: number;
};

/** Statistiken på startsidan: inkomna signaler, aktiverade personer (mejl skickat / LinkedIn-förfrågan eller meddelande) och svar. */
export async function outreachStats(tenantId: string, days: number): Promise<OutreachStats> {
  const db = createAdminClient();
  const since = new Date(Date.now() - days * DAY).toISOString();
  const [{ count: signals }, { data: sends }, { data: lis }, { data: reps }] = await Promise.all([
    db.from('events').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId).gte('received_at', since),
    db.from('email_sends').select('contact_id').eq('tenant_id', tenantId).gte('sent_at', since).limit(10000),
    db.from('linkedin_outreach').select('contact_id').eq('tenant_id', tenantId).gte('created_at', since)
      .in('status', ['invite_pending', 'message_scheduled', 'sending', 'message_sent', 'connected']).limit(10000),
    db.from('outreach_replies').select('contact_id, channel').eq('tenant_id', tenantId).gte('replied_at', since).limit(10000),
  ]);
  const ids = (rows: { contact_id: string | null }[] | null) => new Set((rows ?? []).map((r) => r.contact_id).filter(Boolean) as string[]);
  const e = ids(sends), l = ids(lis);
  const r = reps ?? [];
  return {
    days, signals: signals ?? 0,
    activated: new Set([...e, ...l]).size, activatedEmail: e.size, activatedLinkedIn: l.size,
    replied: new Set(r.map((x) => x.contact_id ?? `x${Math.random()}`)).size,
    repliedEmail: r.filter((x) => x.channel === 'email').length, repliedLinkedIn: r.filter((x) => x.channel === 'linkedin').length,
  };
}
