import 'server-only';
import { createAdminClient } from './supabase/admin';

export type ReferenceCompany = {
  id: string; name: string; domain: string | null; country: string | null; industry: string | null; employees: number | null;
  description: string | null; reference_note: string | null; fit_score: number | null; fit_summary: string | null;
};
export type IcpSettings = {
  disqualifiers: string; updated_by: string | null; updated_at: string | null;
  qualifiers: string; qualifiers_updated_by: string | null; qualifiers_updated_at: string | null;
  references: ReferenceCompany[];
};

export async function getIcpSettings(tenantId: string): Promise<IcpSettings> {
  const db = createAdminClient();
  const [{ data: ctx }, { data: refs }] = await Promise.all([
    db.from('tenant_context').select('disqualifiers, disqualifiers_updated_by, disqualifiers_updated_at, qualifiers, qualifiers_updated_by, qualifiers_updated_at').eq('tenant_id', tenantId).maybeSingle(),
    db.from('companies').select('id, name, domain, country, industry, employees, description, reference_note, fit_score, fit_summary')
      .eq('tenant_id', tenantId).eq('is_reference', true).order('reference_marked_at', { ascending: false }).limit(50),
  ]);
  return {
    disqualifiers: ctx?.disqualifiers ?? '', updated_by: ctx?.disqualifiers_updated_by ?? null, updated_at: ctx?.disqualifiers_updated_at ?? null,
    qualifiers: ctx?.qualifiers ?? '', qualifiers_updated_by: ctx?.qualifiers_updated_by ?? null, qualifiers_updated_at: ctx?.qualifiers_updated_at ?? null,
    references: (refs ?? []) as ReferenceCompany[],
  };
}

export function referencesText(refs: ReferenceCompany[], max = 25) {
  return refs.slice(0, max).map((r) => {
    const facts = [r.domain, r.country, r.industry, r.employees ? `${r.employees} employees` : null].filter(Boolean).join(' · ');
    return `- ${r.name}${facts ? ` (${facts})` : ''}${r.description ? `: ${r.description}` : ''}${r.reference_note ? `\n  Why they are a great fit: ${r.reference_note}` : r.fit_summary ? `\n  Fit notes: ${r.fit_summary}` : ''}`;
  }).join('\n');
}

/** Promptdel för fit-bedömning och sökning: diskvalificeringskriterier och referensbolag. */
export function icpPrompt(s: IcpSettings) {
  let out = '';
  if (s.qualifiers.trim()) out += `QUALIFICATION CRITERIA – signs of an especially strong fit. Each criterion a company clearly meets should raise its score markedly; a company meeting several of them (and no disqualification criterion) should score 80 or higher:\n${s.qualifiers.trim().slice(0, 5000)}\n\n`;
  if (s.disqualifiers.trim()) out += `DISQUALIFICATION CRITERIA – a company that meets ANY of these is not a fit, regardless of anything else:\n${s.disqualifiers.trim().slice(0, 5000)}\n\n`;
  if (s.references.length) out += `REFERENCE CUSTOMERS – real examples of companies that are a great fit for us. Use them to calibrate: companies similar to these (business model, size, industry, region, situation) should score high:\n${referencesText(s.references)}\n\n`;
  return out;
}

export async function getSignalSensitivity(tenantId: string) {
  const { cleanSensitivity } = await import('./sensitivity');
  const { data } = await createAdminClient().from('tenants').select('signal_sensitivity').eq('id', tenantId).maybeSingle();
  return cleanSensitivity(data?.signal_sensitivity ?? 3);
}
