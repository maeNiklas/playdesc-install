import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { DeskCompany, DeskEvent } from './desk';
import { blockMatcher, listBlocklist, markBlocked } from './blocklist';

const COMPANY_COLS = 'id, name, domain, country, description, owner_email, industry, employees, icp_fit, fit_grade, fit_score, fit_summary, fit_disqualified, quarantined_at, quarantine_reason, quarantined_by, hyperfocus_at, crm_id, crm_url, people_lookup_status, people_lookup_at, contacts(id, full_name, title, email, phone, linkedin_url, email_language, email_sequence_steps, email_lookup_status, email_lookup_at, linkedin_lookup_status, linkedin_lookup_at, phone_lookup_status, phone_lookup_at)';
const EVENT_COLS = 'id, company_id, contact_id, source, type, title, summary, details, subject, url, occurred_at, base_score, relevance, status, snoozed_until, handled_at, slack_sent_at';

/**
 * Hämtar signalerna för desken och BARA de bolag som har signaler.
 * (Att hämta alla bolag slog i databasens tak på 1 000 rader när CRM-synken lagt in fler,
 * och då föll signalerna för övriga bolag bort.)
 */
export async function loadDeskData(db: SupabaseClient, tenantId: string, days = 60) {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const events: DeskEvent[] = [];
  for (let from = 0; from < 5000; from += 1000) {
    // Med: signaler som hänt de senaste dagarna ELLER loggats de senaste dagarna (en nyss hittad, äldre händelse ska också synas).
    const { data } = await db.from('events').select(EVENT_COLS).eq('tenant_id', tenantId).or(`occurred_at.gte.${since},received_at.gte.${since}`)
      .order('occurred_at', { ascending: false }).range(from, from + 999);
    events.push(...((data ?? []) as unknown as DeskEvent[]));
    if (!data || data.length < 1000) break;
  }
  const ids = [...new Set(events.map((e) => e.company_id))];
  const chunks: string[][] = [];
  for (let k = 0; k < ids.length; k += 200) chunks.push(ids.slice(k, k + 200));
  // Bolag, svartlista och aktiviteter hämtas samtidigt i stället för efter varandra.
  const [companyParts, blocklist, activityParts] = await Promise.all([
    Promise.all(chunks.map((c) => db.from('companies').select(COMPANY_COLS).eq('tenant_id', tenantId).in('id', c))),
    listBlocklist(tenantId),
    // Aktiviteter från kundens egna system (API) för bolagen i desken.
    Promise.all(chunks.map((c) => db.from('activities').select('id, company_id, type, direction, subject, note, outcome, actor, occurred_at, source, contacts(full_name)')
      .eq('tenant_id', tenantId).in('company_id', c).order('occurred_at', { ascending: false }).limit(1000))),
  ]);
  const companies: DeskCompany[] = companyParts.flatMap((r) => (r.data ?? []) as unknown as DeskCompany[]);
  // Svartlistade personer får en anledning som visas vid block-ikonen.
  if (blocklist.length) {
    const match = blockMatcher(blocklist);
    for (const c of companies) markBlocked((c as any).contacts ?? [], match, c.name, c.id);
  }
  const byCo = new Map<string, any[]>();
  for (const part of activityParts) {
    for (const a of (part.data ?? []) as any[]) {
      const list = byCo.get(a.company_id) ?? [];
      if (list.length < 20) list.push({ ...a, contact_name: a.contacts?.full_name ?? null, contacts: undefined });
      byCo.set(a.company_id, list);
    }
  }
  for (const c of companies) if (byCo.has(c.id)) (c as any).activities = byCo.get(c.id);
  return { companies, events };
}
