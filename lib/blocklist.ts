import 'server-only';
import { linkedinKey } from './matching';
import { createAdminClient } from './supabase/admin';

export type BlockEntry = {
  id: string; first_name: string | null; last_name: string | null; company_name: string | null;
  email: string | null; linkedin_url: string | null; reason: string; created_by: string | null; created_at: string;
};

export async function listBlocklist(tenantId: string): Promise<BlockEntry[]> {
  const { data } = await createAdminClient().from('do_not_contact')
    .select('id, first_name, last_name, company_name, email, linkedin_url, reason, created_by, created_at')
    .eq('tenant_id', tenantId).order('created_at', { ascending: false }).limit(5000);
  return (data ?? []) as BlockEntry[];
}

const fold = (s?: string | null) => (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const companyCore = (s?: string | null) => fold(s).replace(/\b(ab|aktiebolag|ltd|limited|inc|gmbh|as|oy|aps|plc|llc|group|sverige|sweden)\b/g, '').replace(/\s+/g, ' ').trim();

type Person = { full_name?: string | null; email?: string | null; linkedin_url?: string | null };

/**
 * Bygger en matchare för en kunds svartlista. En person matchar om
 * e-post eller LinkedIn-profil är densamma, eller om för- och efternamn stämmer
 * (och, om bolag angetts i listan, bolaget också stämmer).
 */
export function blockMatcher(entries: BlockEntry[]) {
  const byEmail = new Map<string, string>();
  const byLinkedin = new Map<string, string>();
  const byName: { name: string; company: string; reason: string }[] = [];
  for (const e of entries) {
    if (e.email) byEmail.set(e.email.trim().toLowerCase(), e.reason);
    const li = linkedinKey(e.linkedin_url);
    if (li) byLinkedin.set(li, e.reason);
    const name = fold([e.first_name, e.last_name].filter(Boolean).join(' '));
    if (e.first_name && e.last_name && name) byName.push({ name, company: companyCore(e.company_name), reason: e.reason });
  }
  return (p: Person, companyName?: string | null): string | null => {
    const email = p.email?.trim().toLowerCase();
    if (email && byEmail.has(email)) return byEmail.get(email)!;
    const li = linkedinKey(p.linkedin_url);
    if (li && byLinkedin.has(li)) return byLinkedin.get(li)!;
    const name = fold(p.full_name);
    if (name) {
      const co = companyCore(companyName);
      const hit = byName.find((b) => b.name === name && (!b.company || !co || co === b.company || co.includes(b.company) || b.company.includes(co)));
      if (hit) return hit.reason;
    }
    return null;
  };
}

/** Lägger på `blocked_reason` på kontakterna (muterar och returnerar listan). */
export function markBlocked<T extends Person>(contacts: T[], match: ReturnType<typeof blockMatcher>, companyName?: string | null): (T & { blocked_reason: string | null })[] {
  for (const c of contacts as any[]) c.blocked_reason = match(c, companyName ?? c.company?.name ?? null);
  return contacts as (T & { blocked_reason: string | null })[];
}

/** Svartlistad? Returnerar anledningen, annars null. Används innan något skickas. */
export async function blockedReason(tenantId: string, contactId: string): Promise<string | null> {
  const db = createAdminClient();
  const { data: c } = await db.from('contacts').select('full_name, email, linkedin_url, company:companies(name)').eq('tenant_id', tenantId).eq('id', contactId).maybeSingle();
  if (!c) return null;
  const entries = await listBlocklist(tenantId);
  if (!entries.length) return null;
  const co = (Array.isArray(c.company) ? c.company[0] : c.company) as { name?: string } | null;
  return blockMatcher(entries)(c, co?.name ?? null);
}
