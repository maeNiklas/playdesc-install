import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { MatchRules } from './intake';
import { normalizeDomain } from './normalize';

// Hur en inkommande signal kopplas till befintliga bolag och personer.
// Bolag: domän (alltid) → exakt bolagsnamn (om bolaget saknar domän eller har samma domän).
// Person: e-post → LinkedIn-URL (över hela kontot) → exakt namn, men bara på samma bolag.

export type CompanyHow = 'domain' | 'name' | 'contact' | 'new' | 'manual';
export type ContactHow = 'email' | 'linkedin' | 'name' | 'new' | 'manual';
export type MatchInfo = { company: CompanyHow; contact?: ContactHow | null; notes?: string[] };

const FREE_MAIL = new Set(['gmail.com', 'googlemail.com', 'hotmail.com', 'hotmail.se', 'outlook.com', 'outlook.se', 'live.com', 'live.se', 'msn.com',
  'yahoo.com', 'yahoo.se', 'icloud.com', 'me.com', 'mac.com', 'aol.com', 'proton.me', 'protonmail.com', 'gmx.com', 'gmx.de', 'telia.com', 'spray.se', 'bredband.net']);

export const cleanName = (s?: string | null) => (s ?? '').replace(/\s+/g, ' ').trim();
/** Mönster för exakt (skiftlägesokänslig) jämförelse med ilike – % och _ i namnet tolkas som tecken. */
export const exactLike = (s: string) => cleanName(s).replace(/[\\%_]/g, (c) => '\\' + c);

/** "https://www.linkedin.com/in/anna-svensson-123/?x=1" → "linkedin.com/in/anna-svensson-123" */
export function linkedinKey(url?: string | null): string | null {
  if (!url) return null;
  const m = String(url).toLowerCase().match(/linkedin\.com\/(in|pub|company)\/([^/?#\s]+)/);
  return m ? `linkedin.com/${m[1]}/${decodeURIComponent(m[2])}` : null;
}

export function emailDomain(email?: string | null): string | null {
  const d = email?.toLowerCase().split('@')[1]?.trim();
  return d && d.includes('.') && !FREE_MAIL.has(d) ? d : null;
}

/** "acme-group.se" → "Acme Group" (namn på ett bolag som skapas från en e-postdomän). */
export function companyNameFromDomain(domain: string): string {
  const parts = domain.toLowerCase().replace(/^(www|mail|email|e|m)\./, '').split('.');
  const core = parts.length > 2 && /^(co|com|org|net|ac)$/.test(parts[parts.length - 2]) ? parts[parts.length - 3] : parts[parts.length - 2] ?? parts[0];
  return core.split(/[-_]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ') || domain;
}

/** "anna.svensson@acme.se" → "Anna Svensson" (när en person bara skickas med e-post). */
export function nameFromEmail(email?: string | null): string | null {
  const local = email?.split('@')[0];
  if (!local) return null;
  const parts = local.split(/[._-]+/).filter((p) => p && !/^\d+$/.test(p));
  return parts.length ? parts.map((p) => p[0].toUpperCase() + p.slice(1)).join(' ') : null;
}

export async function findCompany(db: SupabaseClient, tenantId: string, c: { domain?: string | null; name?: string | null }, rules: MatchRules):
  Promise<{ id: string; how: CompanyHow; domain: string | null; note?: string } | null> {
  const domain = normalizeDomain(c.domain);
  if (domain) {
    const { data } = await db.from('companies').select('id, domain').eq('tenant_id', tenantId).eq('domain', domain).maybeSingle();
    if (data) return { id: data.id, how: 'domain', domain: data.domain };
  }
  const name = cleanName(c.name);
  if (rules.company_name && name) {
    const { data } = await db.from('companies').select('id, domain').eq('tenant_id', tenantId).ilike('name', exactLike(name)).limit(5);
    // Samma namn men en annan domän är ett annat bolag.
    const hits = (data ?? []).filter((x) => !domain || !x.domain || x.domain === domain);
    if (hits.length) return { id: hits[0].id, how: 'name', domain: hits[0].domain, note: hits.length > 1 ? `${hits.length} companies are named “${name}” – the first was used` : undefined };
  }
  return null;
}

export async function findContact(db: SupabaseClient, tenantId: string, companyId: string | null, p: { email?: string | null; linkedin_url?: string | null; full_name?: string | null }, rules: MatchRules):
  Promise<{ id: string; company_id: string; how: ContactHow; note?: string } | null> {
  const base = () => db.from('contacts').select('id, company_id').eq('tenant_id', tenantId);
  const email = p.email?.trim().toLowerCase();
  if (rules.contact_email && email) {
    const { data } = await base().eq('email', email).limit(1).maybeSingle();
    if (data) return { id: data.id, company_id: data.company_id, how: 'email' };
  }
  const li = linkedinKey(p.linkedin_url);
  if (rules.contact_linkedin && li) {
    const { data } = await base().ilike('linkedin_url', `%${exactLike(li)}%`).limit(5);
    const hit = data?.[0];
    if (hit) return { id: hit.id, company_id: hit.company_id, how: 'linkedin' };
  }
  const name = cleanName(p.full_name);
  if (rules.contact_name && name && companyId) {
    // Namn räcker bara när personen finns på samma bolag.
    const { data } = await base().eq('company_id', companyId).ilike('full_name', exactLike(name)).limit(3);
    if (data?.length) return { id: data[0].id, company_id: data[0].company_id, how: 'name', note: data.length > 1 ? `${data.length} people named “${name}” at this company – the first was used` : undefined };
  }
  return null;
}

export const COMPANY_HOW: Record<CompanyHow, string> = {
  domain: 'Matched on domain', name: 'Matched on exact company name', contact: 'Found via the person', new: 'New company created', manual: 'Set manually',
};
export const CONTACT_HOW: Record<ContactHow, string> = {
  email: 'Matched on email', linkedin: 'Matched on LinkedIn URL', name: 'Matched on name at the same company', new: 'New person created', manual: 'Set manually',
};
