import 'server-only';
import { getLinkup } from './linkup';
import { createAdminClient } from './supabase/admin';
import { linkedInSendTime } from './work-hours';
import { track } from './tenant-jobs';

/** Nyckel för en LinkedIn-profil: delen efter /in/, gemener. */
export function profileKey(url: string | null | undefined): string | null {
  if (!url) return null;
  const m = String(url).match(/linkedin\.com\/in\/([^/?#]+)/i);
  if (!m) return null;
  try { return decodeURIComponent(m[1]).toLowerCase(); } catch { return m[1].toLowerCase(); }
}
const norm = (n: string | null | undefined) => String(n ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Hämtar de senaste LinkedIn-kontakterna och sparar nya (någon har accepterat en förfrågan eller blivit kontakt).
 * Väntande förfrågningar från playdesc som nu är accepterade markeras direkt och deras meddelande schemaläggs.
 * Frågar LinkedIn högst var minIntervalMs per kund.
 */
export async function syncNewConnections(tenantId: string, minIntervalMs = 15 * 60_000): Promise<{ skipped?: true; added: number; accepted: number }> {
  const db = createAdminClient();
  const { data: integ } = await db.from('tenant_integrations').select('config').eq('tenant_id', tenantId).eq('provider', 'linkupapi').maybeSingle();
  if (!integ) return { skipped: true, added: 0, accepted: 0 };
  const last = (integ.config as any)?.connSyncAt as string | undefined;
  if (last && Date.now() - Date.parse(last) < minIntervalMs) return { skipped: true, added: 0, accepted: 0 };
  const li = await getLinkup(tenantId);
  if (!li?.accountId) return { skipped: true, added: 0, accepted: 0 };
  // Markera tidpunkten först så att två samtidiga sidvisningar inte frågar LinkedIn båda två.
  const { data: fresh } = await db.from('tenant_integrations').select('config').eq('tenant_id', tenantId).eq('provider', 'linkupapi').maybeSingle();
  await db.from('tenant_integrations').update({ config: { ...((fresh?.config as any) ?? {}), connSyncAt: new Date().toISOString() } }).eq('tenant_id', tenantId).eq('provider', 'linkupapi');

  const recent = (await li.recentConnections(40)).map((c) => ({ ...c, key: profileKey(c.profileUrl) })).filter((c) => c.key);
  if (!recent.length) return { added: 0, accepted: 0 };
  const keys = recent.map((c) => c.key!);

  const [{ data: seen }, { count: total }, { data: pending }] = await Promise.all([
    db.from('linkedin_connections').select('profile_key').eq('tenant_id', tenantId).in('profile_key', keys),
    db.from('linkedin_connections').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId),
    db.from('linkedin_outreach').select('id, profile_url, message, delay_days, contact_id, contacts(full_name)').eq('tenant_id', tenantId).eq('status', 'invite_pending').limit(500),
  ]);
  const seenKeys = new Set((seen ?? []).map((r) => r.profile_key));
  const firstRun = !total;
  const now = new Date();

  // Väntande förfrågningar från playdesc som nu syns bland kontakterna = accepterade.
  const byKey = new Map(recent.map((c) => [c.key!, c]));
  const byName = new Map(recent.map((c) => [norm(c.name), c]));
  let accepted = 0;
  const outreachFor = new Map<string, { id: string; contact_id: string | null }>();
  for (const o of pending ?? []) {
    const hit = byKey.get(profileKey(o.profile_url) ?? '') ?? byName.get(norm((o as any).contacts?.full_name));
    if (!hit) continue;
    const { data: upd } = await db.from('linkedin_outreach').update(o.message
      ? { status: 'message_scheduled', connected_at: now.toISOString(), last_checked_at: now.toISOString(), message_send_at: linkedInSendTime(o.delay_days ?? 1, now).toISOString() }
      : { status: 'connected', connected_at: now.toISOString(), last_checked_at: now.toISOString() }).eq('id', o.id).eq('status', 'invite_pending').select('id').maybeSingle();
    if (upd) { accepted++; track(tenantId, 'linkedin_accepted'); }
    outreachFor.set(hit.key!, { id: o.id, contact_id: o.contact_id });
  }

  const newOnes = recent.filter((c) => !seenKeys.has(c.key!));
  if (newOnes.length) {
    // Koppla till kontakter i playdesc på LinkedIn-adress eller namn.
    const { data: contacts } = await db.from('contacts').select('id, full_name').eq('tenant_id', tenantId)
      .in('full_name', newOnes.map((c) => c.name)).limit(200);
    const cByName = new Map((contacts ?? []).map((c) => [norm(c.full_name), c.id]));
    await db.from('linkedin_connections').upsert(newOnes.map((c) => ({
      tenant_id: tenantId, profile_key: c.key!, profile_url: c.profileUrl, name: c.name, title: c.title, picture: c.picture,
      contact_id: outreachFor.get(c.key!)?.contact_id ?? cByName.get(norm(c.name)) ?? null,
      outreach_id: outreachFor.get(c.key!)?.id ?? null,
      // Första gången: det som redan fanns räknas inte som nytt – utom de som svarar på en förfrågan från playdesc.
      baseline: firstRun && !outreachFor.has(c.key!),
      first_seen_at: now.toISOString(),
    })), { onConflict: 'tenant_id,profile_key', ignoreDuplicates: true });
  }
  return { added: firstRun ? 0 : newOnes.length, accepted };
}

/** För cron: alla kunder med LinkedIn kopplat. */
export async function syncAllNewConnections(deadline: number) {
  const db = createAdminClient();
  const { data } = await db.from('tenant_integrations').select('tenant_id').eq('provider', 'linkupapi');
  const res = { tenants: 0, added: 0, accepted: 0, errors: 0 };
  for (const r of data ?? []) {
    if (Date.now() > deadline) break;
    try {
      const x = await syncNewConnections(r.tenant_id);
      if (!x.skipped) { res.tenants++; res.added += x.added; res.accepted += x.accepted; }
    } catch { res.errors++; }
  }
  return res;
}
