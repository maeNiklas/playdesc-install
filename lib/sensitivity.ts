// Signalkänslighet: avgör vilka signaler som räknas som giltiga, utifrån signaltypens styrka,
// relevansen mot "What to listen for" och bolagets ICP-matchning. Delas av desken (klient) och MCP (server).

export type Relevance = 'strong' | 'medium' | 'weak';
export const SENSITIVITY = {
  1: { label: 'Very strict', min: 8, hideDisqualified: true, guidance: 'Only log and surface STRONG signals that clearly match the strong signals in "What to listen for", at companies with a good ICP fit. Skip anything indirect, weak or uncertain.' },
  2: { label: 'Strict', min: 6, hideDisqualified: true, guidance: 'Log clear, relevant signals that match "What to listen for". Skip weak or indirect events unless the company is a strong ICP fit.' },
  3: { label: 'Balanced', min: 3, hideDisqualified: true, guidance: 'Log signals that are relevant to "What to listen for"; weak signals only when the company is a good ICP fit.' },
  4: { label: 'Inclusive', min: 1.5, hideDisqualified: false, guidance: 'Log most relevant events, including weaker or indirect signals, as long as they relate to "What to listen for".' },
  5: { label: 'Everything', min: 0, hideDisqualified: false, guidance: 'Log every event that could possibly be relevant, including weak and indirect signals.' },
} as const;
export type SensitivityLevel = keyof typeof SENSITIVITY;

export const cleanSensitivity = (v: unknown): SensitivityLevel => {
  const n = Math.round(Number(v));
  return (n >= 1 && n <= 5 ? n : 3) as SensitivityLevel;
};

const REL_FACTOR: Record<string, number> = { strong: 1.3, medium: 1, weak: 0.6 };

/** Signalens styrka: typvikt × relevans × ICP-faktor (0,5–1,5; 1 om ej bedömt). */
export function signalStrength(e: { base_score: number; relevance?: string | null }, c: { icp_fit?: number | null } | undefined) {
  return Number(e.base_score) * (REL_FACTOR[e.relevance ?? ''] ?? 1) * Number(c?.icp_fit ?? 1);
}

export function passesSensitivity(
  e: { base_score: number; relevance?: string | null; details?: unknown },
  c: { icp_fit?: number | null; fit_disqualified?: boolean | null; hyperfocus_at?: string | null } | undefined,
  level: SensitivityLevel,
) {
  // Manuellt tillagda företag/personer (t.ex. via MCP) ska alltid synas.
  // Signal Sourcing-träffar på bevakade bolag ska alltid hamna i desken.
  const d = e.details as { added_via?: string; sourced_via?: string } | null | undefined;
  if (d?.added_via || d?.sourced_via) return true;
  // Hyperfokus: inget sorteras bort som för svagt.
  if (c?.hyperfocus_at) return true;
  const s = SENSITIVITY[level];
  if (s.hideDisqualified && c?.fit_disqualified) return false;
  return signalStrength(e, c) >= s.min;
}
