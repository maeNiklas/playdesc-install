import 'server-only';
import { getAi } from './ai';
import { contextAsText, getListeningBrief, getTenantContextDoc, listContextFiles, fullContextText } from './context';
import { getIcpSettings, icpPrompt } from './icp';
import { createAdminClient } from './supabase/admin';
import { REVENUE_BONUS, fmtTkr } from './allabolag';

export type FitResult = {
  score: number; grade: 'A' | 'B' | 'C' | 'D'; summary: string; disqualified: boolean; disqualified_reason: string | null; qualifiers_met: string[];
  reasons_for: string[]; reasons_against: string[]; sources: { url: string; title: string | null }[];
};

export const gradeFor = (score: number): FitResult['grade'] => (score >= 75 ? 'A' : score >= 55 ? 'B' : score >= 35 ? 'C' : 'D');
/** Betyget påverkar prioriteringen i Opportunity Desk: 0 → ×0.5, 50 → ×1.0, 100 → ×1.5. */
export const icpFactor = (score: number) => Math.round((0.5 + score / 100) * 100) / 100;

const str = (v: unknown, n = 600) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const list = (v: unknown) => (Array.isArray(v) ? v.map((x) => str(x, 300)).filter(Boolean).slice(0, 6) : []);

/** Söker information om bolaget på webben och betygsätter hur väl det passar kundens erbjudande och ICP. */
export async function evaluateCompanyFit(tenantId: string, tenantName: string, companyId: string, byEmail: string) {
  const db = createAdminClient();
  const [ai, doc, files, listening, icp, { data: c }] = await Promise.all([
    getAi(tenantId), getTenantContextDoc(tenantId), listContextFiles(tenantId), getListeningBrief(tenantId), getIcpSettings(tenantId),
    db.from('companies').select('id, name, domain, country, description, industry, employees, linkedin_url, org_number, revenue_tkr, profit_tkr, financial_year, revenue_icp_match').eq('tenant_id', tenantId).eq('id', companyId).maybeSingle(),
  ]);
  if (!c) throw new Error('Company not found.');
  if (!ai) throw new Error('No AI account is connected. Connect ChatGPT or Claude under Settings → Integrations.');
  if (!contextAsText(doc) && !files.length) throw new Error('Describe your business and ideal customer under Context first – the fit is graded against it.');

  const about = [
    `Name: ${c.name}`, c.domain && `Website: ${c.domain}`, c.country && `Country: ${c.country}`, c.industry && `Industry: ${c.industry}`,
    c.employees && `Employees: ${c.employees}`, c.linkedin_url && `LinkedIn: ${c.linkedin_url}`, c.description && `Known description: ${c.description}`,
    c.org_number && `Swedish org. number: ${c.org_number}`,
    c.revenue_tkr != null && `Revenue ${c.financial_year ?? 'latest year'} (confirmed on allabolag.se): ${fmtTkr(c.revenue_tkr)}`,
    c.profit_tkr != null && `Profit after financial items ${c.financial_year ?? 'latest year'} (allabolag.se): ${fmtTkr(c.profit_tkr)}`,
  ].filter(Boolean).join('\n');
  const prompt = `You assess how well a company fits as a customer for ${tenantName}.

ABOUT ${tenantName.toUpperCase()} (the seller) – what we do and who we sell to:
${fullContextText(doc, files, 12000)}
${listening.content ? `\nWHAT ${tenantName.toUpperCase()} LISTENS FOR:\n${listening.content.slice(0, 4000)}\n` : ''}
${icpPrompt({ ...icp, references: icp.references.filter((r) => r.id !== companyId) })}COMPANY TO ASSESS:
${about}

Search the web for current information about this company (its website, what it does, size, country, industry, growth, recent news). Make sure you research the right company – use the website domain when given.
Then grade the fit against our offering and ideal customer profile:
- 75–100 (A): strong fit – matches our ICP on most criteria
- 55–74 (B): good fit with some gaps
- 35–54 (C): weak or uncertain fit
- 0–34 (D): poor fit or outside our ICP
If the company meets any disqualification criterion, set "disqualified": true, give the reason, and score it 20 or lower.
Be honest and specific; base the grade only on facts you found and on our context. If you cannot find reliable information, give a low-confidence C and say so.

Reply with ONLY a JSON object, no other text:
{"score": 0-100, "disqualified": true or false, "disqualified_reason": "which criterion and why, or null", "qualifiers_met": ["each qualification criterion the company clearly meets, briefly with evidence"], "summary": "1–2 sentences on why, in English", "reasons_for": ["..."], "reasons_against": ["..."], "company_description": "one sentence on what the company does", "country": "country or null", "industry": "industry or null", "employees": number or null}`;

  const r = await ai.searchWeb(prompt);
  const json = r.text.slice(r.text.indexOf('{'), r.text.lastIndexOf('}') + 1);
  let out: any;
  try { out = JSON.parse(json); } catch { throw new Error('The AI did not return a readable assessment. Try again.'); }
  const disqualified = out.disqualified === true;
  let score = Math.max(0, Math.min(100, Math.round(Number(out.score))));
  if (!Number.isFinite(score)) throw new Error('The AI did not return a score. Try again.');
  if (disqualified) score = Math.min(score, 20);
  // Omsättning bekräftad på allabolag.se som stämmer med ICP:n ger extra poäng.
  const bonus = !disqualified && c.revenue_icp_match === true ? REVENUE_BONUS : 0;
  score = Math.min(100, score + bonus);
  const result: FitResult = {
    score, grade: gradeFor(score), summary: str(out.summary, 800), disqualified,
    disqualified_reason: disqualified ? (str(out.disqualified_reason, 400) || 'Meets a disqualification criterion') : null,
    qualifiers_met: disqualified ? [] : list(out.qualifiers_met),
    reasons_for: [...(bonus ? [`Revenue confirmed on allabolag.se matches the ICP (+${bonus} points)`] : []), ...list(out.reasons_for)].slice(0, 7),
    reasons_against: list(out.reasons_against), sources: r.sources.slice(0, 12),
  };
  const patch: Record<string, unknown> = {
    fit_score: result.score, fit_grade: result.grade, fit_summary: result.summary,
    fit_reasons: { for: result.reasons_for, against: result.reasons_against }, fit_sources: result.sources,
    fit_evaluated_at: new Date().toISOString(), fit_evaluated_by: byEmail, icp_fit: icpFactor(result.score),
    fit_disqualified: result.disqualified, fit_disqualified_reason: result.disqualified_reason, fit_qualifiers_met: result.qualifiers_met,
    fit_revenue_bonus: bonus,
  };
  // Fyll i uppgifter som saknas – skriv aldrig över befintliga.
  if (!c.description && str(out.company_description)) patch.description = str(out.company_description);
  if (!c.country && str(out.country, 80) && out.country !== 'null') patch.country = str(out.country, 80);
  if (!c.industry && str(out.industry, 80) && out.industry !== 'null') patch.industry = str(out.industry, 80);
  if (!c.employees && Number.isInteger(Number(out.employees)) && Number(out.employees) > 0) patch.employees = Number(out.employees);
  const { error } = await db.from('companies').update(patch).eq('tenant_id', tenantId).eq('id', companyId);
  if (error) throw new Error(error.message);
  return result;
}
