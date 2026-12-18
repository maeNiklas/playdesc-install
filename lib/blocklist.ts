import 'server-only';
import { linkedinKey } from './matching';
import { createAdminClient } from './supabase/admin';

export type BlockEntry = {
  id: string; first_name: string | null; last_name: string | null; company_name: string | null;
  email: string | null; linkedin_url: string | null; reason: string; created_by: string | null; created_at: string;
  /** Satt för bolag i karantän: alla på bolaget räknas som spärrade. */
  company_id?: string | null;
};

/** Svartlistan. Med quarantine (standard) kommer även bolag i karantän med, så att ingen på dem kontaktas. */
export async function listBlocklist(tenantId: string, { quarantine = true }: { quarantine?: boolean } = {}): Promise<BlockEntry[]> {
  const db = createAdminClient();
  const [{ data }, q] = await Promise.all([
    db.from('do_not_contact')
      .select('id, first_name, last_name, company_name, email, linkedin_url, reason, created_by, created_at')
      .eq('tenant_id', tenantId).order('created_at', { ascending: false }).limit(5000),
    quarantine ? db.from('companies').select('id, name, quarantine_reason, quarantined_by, quarantined_at').eq('tenant_id', tenantId).not('quarantined_at', 'is', null).limit(5000) : Promise.resolve({ data: [] as any[] }),
  ]);
  const companies: BlockEntry[] = (q.data ?? []).map((c: any) => ({
    id: `quarantine:${c.id}`, first_name: null, last_name: null, company_name: c.name, email: null, linkedin_url: null,
    reason: quarantineText(c.quarantine_reason), created_by: c.quarantined_by, created_at: c.quarantined_at, company_id: c.id,
  }));
  return [...((data ?? []) as BlockEntry[]), ...companies];
}

/** Texten som visas för personer på ett bolag i karantän. */
export const quarantineText = (reason?: string | null) => `The company is in quarantine${reason ? ` – ${reason}` : ''}`;

const fold = (s?: string | null) => (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const companyCore = (s?: string | null) => fold(s).replace(/\b(ab|aktiebolag|ltd|limited|inc|gmbh|as|oy|aps|plc|llc|group|sverige|sweden)\b/g, '').replace(/\s+/g, ' ').trim();

type Person = { full_name?: string | null; email?: string | null; linkedin_url?: string | null; company_id?: string | null; company?: any };

/**
 * Bygger en matchare för en kunds svartlista. En person matchar om
 * e-post eller LinkedIn-profil är densamma, eller om för- och efternamn stämmer
 * (och, om bolag angetts i listan, bolaget också stämmer).
 */
export function blockMatcher(entries: BlockEntry[]) {
  const byEmail = new Map<string, string>();
  const byLinkedin = new Map<string, string>();
  const byName: { name: string; company: string; reason: string }[] = [];
  const byCompany = new Map<string, string>();
  for (const e of entries) {
    if (e.company_id) { byCompany.set(e.company_id, e.reason); continue; }
    if (e.email) byEmail.set(e.email.trim().toLowerCase(), e.reason);
    const li = linkedinKey(e.linkedin_url);
    if (li) byLinkedin.set(li, e.reason);
    const name = fold([e.first_name, e.last_name].filter(Boolean).join(' '));
    if (e.first_name && e.last_name && name) byName.push({ name, company: companyCore(e.company_name), reason: e.reason });
  }
  return (p: Person, companyName?: string | null, companyId?: string | null): string | null => {
    const co0 = Array.isArray(p.company) ? p.company[0] : p.company;
    const cid = companyId ?? p.company_id ?? co0?.id ?? null;
    if (cid && byCompany.has(cid)) return byCompany.get(cid)!;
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
export function markBlocked<T extends Person>(contacts: T[], match: ReturnType<typeof blockMatcher>, companyName?: string | null, companyId?: string | null): (T & { blocked_reason: string | null })[] {
  for (const c of contacts as any[]) c.blocked_reason = match(c, companyName ?? c.company?.name ?? null, companyId ?? null);
  return contacts as (T & { blocked_reason: string | null })[];
}

/** Svartlistad? Returnerar anledningen, annars null. Används innan något skickas. */
export async function blockedReason(tenantId: string, contactId: string): Promise<string | null> {
  const db = createAdminClient();
  const { data: c } = await db.from('contacts').select('full_name, email, linkedin_url, company_id, company:companies(name, quarantined_at, quarantine_reason)').eq('tenant_id', tenantId).eq('id', contactId).maybeSingle();
  if (!c) return null;
  const q = (Array.isArray(c.company) ? c.company[0] : c.company) as { quarantined_at?: string | null; quarantine_reason?: string | null } | null;
  if (q?.quarantined_at) return quarantineText(q.quarantine_reason);
  const entries = await listBlocklist(tenantId, { quarantine: false });
  if (!entries.length) return null;
  const co = (Array.isArray(c.company) ? c.company[0] : c.company) as { name?: string } | null;
  return blockMatcher(entries)(c, co?.name ?? null);
}
