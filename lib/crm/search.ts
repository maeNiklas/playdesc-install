import 'server-only';
import type { CrmClient, CrmCompany, CrmContact } from './types';

export type CrmSearchHit = { companies: (CrmCompany & { url: string })[]; contacts: (CrmContact & { companyName: string | null })[]; scanned: { companies: number; contacts: number } };

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Hämtar poster live från CRM och filtrerar på nyckelord. Tom nyckelordslista ger de första posterna. */
export async function searchCrm(crm: CrmClient, keywords: string[], opts = { maxScan: 2000, maxHits: 80 }): Promise<CrmSearchHit> {
  const [companies, contacts] = await Promise.all([crm.listCompanies(opts.maxScan), crm.listContacts(opts.maxScan * 2)]);
  const byId = new Map(companies.map((c) => [c.crmId, c]));
  const terms = keywords.map((k) => norm(k.trim())).filter((k) => k.length >= 2);
  const hit = (...fields: (string | null | undefined)[]) => {
    const hay = norm(fields.filter(Boolean).join(' | '));
    return terms.some((t) => hay.includes(t));
  };
  let compHits = terms.length ? companies.filter((c) => hit(c.name, c.domain, c.industry, c.ownerEmail)) : companies.slice(0, opts.maxHits);
  let contHits = terms.length ? contacts.filter((p) => hit(p.fullName, p.title, p.email, p.companyCrmId ? byId.get(p.companyCrmId)?.name : null)) : [];
  // Ta med bolagen till träffade kontakter och kontakterna på träffade bolag.
  const compIds = new Set(compHits.map((c) => c.crmId));
  for (const p of contHits) if (p.companyCrmId && !compIds.has(p.companyCrmId) && byId.has(p.companyCrmId)) { compHits.push(byId.get(p.companyCrmId)!); compIds.add(p.companyCrmId); }
  const contIds = new Set(contHits.map((p) => p.crmId));
  for (const p of contacts) if (p.companyCrmId && compIds.has(p.companyCrmId) && !contIds.has(p.crmId)) { contHits.push(p); contIds.add(p.crmId); }
  compHits = compHits.slice(0, opts.maxHits);
  contHits = contHits.slice(0, opts.maxHits * 2);
  return {
    companies: compHits.map((c) => ({ ...c, url: crm.companyUrl(c.crmId) })),
    contacts: contHits.map((p) => ({ ...p, companyName: p.companyCrmId ? byId.get(p.companyCrmId)?.name ?? null : null })),
    scanned: { companies: companies.length, contacts: contacts.length },
  };
}

export function crmHitsAsText(label: string, h: CrmSearchHit) {
  const lines = [`DATA FROM OUR CRM (${label}) – ${h.companies.length} matching companies and ${h.contacts.length} contacts (scanned ${h.scanned.companies} companies, ${h.scanned.contacts} contacts):`];
  for (const c of h.companies) {
    lines.push(`- Company: ${c.name}${c.domain ? ` (${c.domain})` : ''}${c.industry ? ` · ${c.industry}` : ''}${c.employees ? ` · ${c.employees} employees` : ''}${c.ownerEmail ? ` · owner ${c.ownerEmail}` : ''} · CRM link: ${c.url}`);
    for (const p of h.contacts.filter((x) => x.companyCrmId === c.crmId).slice(0, 8)) {
      lines.push(`    - Contact: ${p.fullName}${p.title ? `, ${p.title}` : ''}${p.email ? ` · ${p.email}` : ''}${p.phone ? ` · ${p.phone}` : ''}`);
    }
  }
  const orphans = h.contacts.filter((p) => !p.companyCrmId || !h.companies.some((c) => c.crmId === p.companyCrmId)).slice(0, 40);
  for (const p of orphans) lines.push(`- Contact: ${p.fullName}${p.title ? `, ${p.title}` : ''}${p.companyName ? ` at ${p.companyName}` : ''}${p.email ? ` · ${p.email}` : ''}`);
  return lines.join('\n').slice(0, 30000);
}
