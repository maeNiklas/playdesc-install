import 'server-only';
import { loadDeskData } from './desk-data';
import { isActive } from './desk';
import { getSignalSensitivity } from './icp';
import { companyScore } from './scoring';
import { passesSensitivity } from './sensitivity';
import { createAdminClient } from './supabase/admin';

export type QueueSort = 'hot' | 'latest';
export type QueueItem = {
  contactId: string; companyId: string;
  name: string; title: string | null; company: string; domain: string | null;
  email: boolean; linkedin: boolean;
  why: string; whyId: string; whyAt: string; personal: boolean; more: number;
  fitGrade: string | null; score: number; focus: boolean;
};

/** Hur länge en person hålls borta från kön efter att man nått ut. */
const CONTACTED_DAYS = 90;

/**
 * Kön: personer att nå ut till, en rad per person, från bolag med aktiva signaler.
 * Personer som signalen handlar om går först; annars de bästa kontakterna på bolaget (max två).
 * Borta: spärrade bolag/personer, de man nyss nått ut till och de man hoppat över.
 */
export async function loadQueue(tenantId: string, sort: QueueSort, limit = 150): Promise<{ items: QueueItem[]; companies: number }> {
  const db = createAdminClient();
  const since = new Date(Date.now() - CONTACTED_DAYS * 86_400_000).toISOString();
  const [{ companies, events }, level, sends, scheduled, li, skips] = await Promise.all([
    loadDeskData(db, tenantId),
    getSignalSensitivity(tenantId),
    db.from('email_sends').select('contact_id').eq('tenant_id', tenantId).gte('sent_at', since).not('contact_id', 'is', null).limit(5000),
    db.from('scheduled_emails').select('contact_id').eq('tenant_id', tenantId).eq('status', 'scheduled').limit(5000),
    db.from('linkedin_outreach').select('contact_id').eq('tenant_id', tenantId).gte('created_at', since).not('status', 'in', '(cancelled,failed)').limit(5000),
    db.from('outreach_skips').select('contact_id').eq('tenant_id', tenantId).gt('until', new Date().toISOString()).limit(5000),
  ]);
  const done = new Set<string>();
  for (const r of [sends.data, scheduled.data, li.data, skips.data]) for (const x of r ?? []) if (x.contact_id) done.add(x.contact_id as string);

  const now = Date.now();
  const byCo = new Map(companies.map((c) => [c.id, c]));
  const active = new Map<string, typeof events>();
  for (const e of events) {
    const c = byCo.get(e.company_id);
    if (!c || !isActive(e, now) || !passesSensitivity(e, c, level)) continue;
    if (!active.has(c.id)) active.set(c.id, []);
    active.get(c.id)!.push(e);
  }

  const items: QueueItem[] = [];
  for (const [cid, evs] of active) {
    const c = byCo.get(cid)!;
    if (c.quarantined_at || c.fit_disqualified) continue;
    evs.sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));
    const score = companyScore(evs, Number(c.icp_fit ?? 1), new Date(now));
    const reachable = (c.contacts ?? []).filter((p) => !p.blocked_reason && !done.has(p.id) && (p.email || p.linkedin_url));
    const mentioned = reachable.filter((p) => evs.some((e) => e.contact_id === p.id));
    // Utan personlig signal: de med både mejl och LinkedIn först.
    const rest = reachable.filter((p) => !mentioned.includes(p))
      .sort((a, b) => Number(!!b.email) + Number(!!b.linkedin_url) - Number(!!a.email) - Number(!!a.linkedin_url));
    const people = mentioned.length ? mentioned.slice(0, 3) : rest.slice(0, 2);
    for (const p of people) {
      const own = evs.find((e) => e.contact_id === p.id);
      // Anledningen: en signal om personen, annars den senaste riktiga händelsen (inte "tillagd via MCP" o.d.).
      const top = own ?? evs.find((e) => !generic(e)) ?? evs[0];
      items.push({
        contactId: p.id, companyId: c.id, name: p.full_name, title: p.title, company: c.name, domain: c.domain,
        email: Boolean(p.email), linkedin: Boolean(p.linkedin_url),
        why: short(top.title), whyId: top.id, whyAt: top.occurred_at, personal: Boolean(own), more: evs.length - 1,
        fitGrade: c.fit_grade ?? null, focus: Boolean(c.hyperfocus_at),
        // En signal om just personen väger tyngre än en om bolaget.
        score: Math.round(score * (own ? 1.3 : 1)),
      });
    }
  }
  items.sort(sort === 'latest'
    ? (a, b) => b.whyAt.localeCompare(a.whyAt) || b.score - a.score
    : (a, b) => b.score - a.score || b.whyAt.localeCompare(a.whyAt));
  return { items: items.slice(0, limit), companies: active.size };
}

function generic(e: { title: string; details?: Record<string, unknown> | null }) {
  const d = e.details as { added_via?: string } | null | undefined;
  return Boolean(d?.added_via) || /^(company|contact|person) added via/i.test(e.title);
}

function short(s: string) {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > 120 ? `${t.slice(0, 117).trimEnd()}…` : t;
}
