import 'server-only';
import { getAi } from './ai';
import { contextAsText, fullContextText, getTenantContextDoc, listContextFiles } from './context';
import { getIcpSettings } from './icp';
import { createAdminClient } from './supabase/admin';

/** Extra poäng på fit-betyget när omsättningen (bekräftad på allabolag.se) stämmer med ICP:n. */
export const REVENUE_BONUS = 10;

/** 123456 tkr → "123,5 MSEK"; 850 tkr → "850 tkr". */
export function fmtTkr(tkr: number) {
  const sign = tkr < 0 ? '−' : '';
  const a = Math.abs(tkr);
  if (a >= 1_000_000) return `${sign}${(a / 1_000_000).toLocaleString('sv-SE', { maximumFractionDigits: 1 })} mdr SEK`;
  if (a >= 1000) return `${sign}${(a / 1000).toLocaleString('sv-SE', { maximumFractionDigits: 1 })} MSEK`;
  return `${sign}${a.toLocaleString('sv-SE')} tkr`;
}

const gradeFor = (score: number) => (score >= 75 ? 'A' : score >= 55 ? 'B' : score >= 35 ? 'C' : 'D');
const icpFactor = (score: number) => Math.round((0.5 + score / 100) * 100) / 100;

/** "556677-8899" / "5566778899" → "556677-8899". Kräver 10 siffror. */
function cleanOrgNr(v: unknown) {
  const d = String(v ?? '').replace(/\D/g, '');
  return d.length === 10 ? `${d.slice(0, 6)}-${d.slice(6)}` : null;
}
/** Tal i tkr från AI-svaret: 12345, "12 345", "-1 234". */
function tkr(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.round(v);
  const s = String(v ?? '').replace(/[\s ]/g, '').replace('−', '-').replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  return Math.round(Number(s));
}

export type FinancialsResult =
  | { found: false; reason: string }
  | { found: true; org_number: string; name: string; revenue_tkr: number | null; profit_tkr: number | null; year: string | null; url: string | null; icp_match: boolean | null; icp_note: string | null; bonus: number };

/**
 * Söker bolaget på allabolag.se (AI-webbsökning begränsad till den webbplatsen) och sparar
 * organisationsnummer, senaste årets omsättning och resultat. Bedömer också om omsättningen
 * stämmer med ICP-beskrivningen i Context och justerar då fit-betyget.
 */
export async function enrichFromAllabolag(tenantId: string, companyId: string, byEmail: string): Promise<FinancialsResult> {
  const db = createAdminClient();
  const [ai, doc, files, icp, { data: c }] = await Promise.all([
    getAi(tenantId), getTenantContextDoc(tenantId), listContextFiles(tenantId), getIcpSettings(tenantId),
    db.from('companies').select('id, name, domain, country, org_number, fit_score, fit_disqualified, fit_revenue_bonus, fit_reasons').eq('tenant_id', tenantId).eq('id', companyId).maybeSingle(),
  ]);
  if (!c) throw new Error('Company not found.');
  if (!ai) throw new Error('No AI account is connected. Connect ChatGPT or Claude under Settings → Integrations.');

  const icpText = [
    contextAsText(doc) || files.length ? fullContextText(doc, files, 6000) : '',
    icp.qualifiers.trim() && `Qualification criteria:\n${icp.qualifiers.trim().slice(0, 1500)}`,
    icp.disqualifiers.trim() && `Disqualification criteria:\n${icp.disqualifiers.trim().slice(0, 1500)}`,
  ].filter(Boolean).join('\n\n');

  const prompt = `Look up this company on allabolag.se (the Swedish company register site) and read its latest annual accounts.

COMPANY: ${c.name}${c.domain ? ` (website: ${c.domain})` : ''}${c.org_number ? `, org. number ${c.org_number}` : ''}${c.country ? `, ${c.country}` : ''}

Search allabolag.se for the company name${c.org_number ? ' or org. number' : ''}. Make sure it is the right company – if several companies have similar names, use the website, org. number and line of business to pick the right one (prefer the operating company, not a holding company, unless only the group fits). Use only figures shown on allabolag.se.

From the latest fiscal year shown, take:
- "Omsättning" (net revenue)
- "Resultat efter finansnetto" (profit after financial items)
Allabolag shows amounts in tkr (thousands of SEK). Give the numbers in tkr exactly as shown, without converting.

${icpText ? `Then decide whether the revenue fits the IDEAL CUSTOMER PROFILE below. Answer "yes" only if the ICP states a revenue/turnover range or size criterion and this revenue is within it, "no" if it states one and the revenue is outside it, and "unknown" if the ICP says nothing about revenue or company size in money terms.

IDEAL CUSTOMER PROFILE:
${icpText}
` : 'There is no ICP description, so set "icp_revenue_match" to "unknown".'}
Reply with ONLY this JSON, no other text:
{"found": true or false, "name": "registered company name", "org_number": "XXXXXX-XXXX", "fiscal_year": "e.g. 2024 or 2023-07 – 2024-06", "revenue_tkr": number or null, "profit_after_financial_items_tkr": number or null, "allabolag_url": "URL of the company page on allabolag.se", "icp_revenue_match": "yes" | "no" | "unknown", "icp_note": "one short sentence: the ICP's revenue range and how this company compares"}`;

  const r = await ai.searchWeb(prompt, { domains: ['allabolag.se'] });
  const json = r.text.slice(r.text.indexOf('{'), r.text.lastIndexOf('}') + 1);
  let out: any;
  try { out = JSON.parse(json); } catch { throw new Error('The AI did not return readable figures from allabolag.se. Try again.'); }

  const org = cleanOrgNr(out.org_number);
  if (out.found === false || !org) {
    await db.from('companies').update({ financials_at: new Date().toISOString(), financials_by: byEmail }).eq('tenant_id', tenantId).eq('id', companyId);
    return { found: false, reason: `${c.name} was not found on allabolag.se${c.domain ? '' : ' – adding the website domain helps the search'}.` };
  }
  const revenue = tkr(out.revenue_tkr);
  const profit = tkr(out.profit_after_financial_items_tkr);
  const url = [String(out.allabolag_url ?? ''), ...r.sources.map((s) => s.url)].find((u) => /^https?:\/\/(www\.)?allabolag\.se\//i.test(u)) ?? null;
  const match = revenue == null ? null : out.icp_revenue_match === 'yes' ? true : out.icp_revenue_match === 'no' ? false : null;
  const note = typeof out.icp_note === 'string' ? out.icp_note.trim().slice(0, 300) : null;

  const patch: Record<string, unknown> = {
    org_number: org, revenue_tkr: revenue, profit_tkr: profit, financial_year: typeof out.fiscal_year === 'string' ? out.fiscal_year.slice(0, 40) : null,
    financials_source_url: url, financials_at: new Date().toISOString(), financials_by: byEmail,
    revenue_icp_match: match, revenue_icp_note: note,
  };
  // Har bolaget redan ett fit-betyg räknas bonusen om direkt (den gamla bonusen dras först av, så den aldrig dubbleras).
  const bonus = match === true && !c.fit_disqualified ? REVENUE_BONUS : 0;
  if (c.fit_score != null) {
    const base = c.fit_score - (c.fit_revenue_bonus ?? 0);
    const score = Math.max(0, Math.min(100, base + bonus));
    const reasons = (c.fit_reasons as any) ?? {};
    const forList = ((reasons.for ?? []) as string[]).filter((x) => !/^Revenue confirmed on allabolag\.se/.test(x));
    patch.fit_score = score; patch.fit_grade = gradeFor(score); patch.icp_fit = icpFactor(score); patch.fit_revenue_bonus = bonus;
    patch.fit_reasons = { ...reasons, for: bonus ? [`Revenue confirmed on allabolag.se matches the ICP (+${bonus} points)`, ...forList] : forList };
  }
  const { error } = await db.from('companies').update(patch).eq('tenant_id', tenantId).eq('id', companyId);
  if (error) throw new Error(error.message);
  return { found: true, org_number: org, name: String(out.name ?? c.name), revenue_tkr: revenue, profit_tkr: profit, year: (patch.financial_year as string) ?? null, url, icp_match: match, icp_note: note, bonus };
}
