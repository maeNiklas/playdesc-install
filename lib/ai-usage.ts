import 'server-only';
import { createAdminClient } from './supabase/admin';

export type AiProvider = 'openai' | 'anthropic';
export type AiUsage = { provider: AiProvider; model: string; tokensIn: number; tokensOut: number; searches?: number };

// Listpriser i USD per miljon tokens (in, ut). Uppskattning – leverantörens faktura är facit.
const PRICES: [RegExp, number, number][] = [
  // Anthropic
  [/fable-5-2|mythos-5-2/, 8, 40], [/fable|mythos/, 10, 50],
  [/opus-5-5/, 4, 20], [/opus-(5|4-[5-9])/, 5, 25], [/opus/, 15, 75],
  [/sonnet-5/, 2, 10], [/sonnet/, 3, 15],
  [/haiku-5/, 0.1, 0.5], [/haiku-4/, 1, 5], [/haiku/, 0.8, 4],
  // OpenAI
  [/gpt-4\.1-nano/, 0.1, 0.4], [/gpt-4\.1-mini/, 0.4, 1.6], [/gpt-4\.1/, 2, 8],
  [/gpt-4o-mini/, 0.15, 0.6], [/gpt-4o/, 2.5, 10],
  [/gpt-5[\w.]*-nano/, 0.05, 0.4], [/gpt-5[\w.]*-mini/, 0.25, 2], [/gpt-5/, 1.25, 10],
  [/o4-mini|o3-mini/, 1.1, 4.4], [/^o\d/, 2, 8],
];
const FALLBACK: Record<AiProvider, [number, number]> = { openai: [2, 8], anthropic: [3, 15] };
/** Webbsökning kostar runt 10 USD per 1 000 sökningar hos båda leverantörerna. */
const PER_SEARCH = 0.01;

export function costUsd(u: AiUsage) {
  const m = (u.model ?? '').toLowerCase();
  const hit = PRICES.find(([re]) => re.test(m));
  const [pin, pout] = hit ? [hit[1], hit[2]] : FALLBACK[u.provider];
  return (u.tokensIn * pin + u.tokensOut * pout) / 1_000_000 + (u.searches ?? 0) * PER_SEARCH;
}

/** Sparar ett anrops förbrukning. Misslyckas tyst – loggningen får aldrig stoppa själva AI-anropet. */
export async function recordAiUsage(tenantId: string, u: AiUsage, feature?: string) {
  if (!u.tokensIn && !u.tokensOut && !u.searches) return;
  try {
    await createAdminClient().from('ai_usage').insert({
      tenant_id: tenantId, provider: u.provider, model: u.model, feature: feature ?? null,
      tokens_in: Math.round(u.tokensIn), tokens_out: Math.round(u.tokensOut), searches: u.searches ?? 0, cost_usd: costUsd(u),
    });
  } catch { /* ignoreras */ }
}

/** Leverantören svarade att kontots krediter/kvot är slut (inte bara tillfällig rate limit). */
export function isCreditsExhausted(e: unknown) {
  const m = String((e as any)?.message ?? e ?? '');
  return /insufficient_quota|credit_balance_exhausted|exceeded your current quota|credit balance is too low|credit balance|billing_hard_limit|\b(OpenAI|Anthropic) 402\b/i.test(m);
}

/** Sparar (eller rensar) att leverantören sagt att krediterna är slut. Visas på startsidan. */
export async function setCreditsExhausted(tenantId: string, provider: AiProvider, on: boolean, detail?: string) {
  try {
    const db = createAdminClient();
    const { data } = await db.from('tenant_integrations').select('config').eq('tenant_id', tenantId).eq('provider', provider).maybeSingle();
    if (!data) return;
    const config: Record<string, unknown> = { ...((data.config as any) ?? {}) };
    if (on) { config.creditsExhaustedAt = new Date().toISOString(); config.creditsExhaustedDetail = (detail ?? '').slice(0, 200); }
    else if (config.creditsExhaustedAt) { config.creditsExhaustedAt = null; config.creditsExhaustedDetail = null; }
    else return;
    await db.from('tenant_integrations').update({ config }).eq('tenant_id', tenantId).eq('provider', provider);
  } catch { /* ignoreras */ }
}

/** OpenAI: försöker läsa saldot från OpenAI. Endpointen är odokumenterad och fungerar inte för alla nycklar – null betyder okänt. */
export async function openAiBalance(key: string): Promise<{ available: number; granted: number } | null> {
  try {
    const r = await fetch('https://api.openai.com/v1/dashboard/billing/credit_grants', {
      headers: { Authorization: `Bearer ${key}` }, cache: 'no-store', signal: AbortSignal.timeout(4000),
    });
    if (!r.ok) return null;
    const d = await r.json();
    const available = Number(d?.total_available);
    if (!Number.isFinite(available)) return null;
    return { available, granted: Number(d?.total_granted) || available };
  } catch { return null; }
}

export type CreditStatus = {
  provider: AiProvider;
  /** Saldot användaren angav, och när. null om inget är angivet. */
  balance: number | null; balanceSetAt: string | null;
  /** Förbrukat sedan saldot angavs. */
  spentSince: number;
  /** Uppskattat kvar: saldo minus förbrukning sedan dess. */
  remaining: number | null;
  last30d: number;
  /** Ungefär hur många dagar saldot räcker i nuvarande takt (senaste 7 dagarna). */
  daysLeft: number | null;
  /** När leverantören senast svarade att krediterna var slut (rensas vid nästa lyckade anrop). */
  exhaustedAt: string | null;
};

async function sumCost(tenantId: string, provider: AiProvider, since: string) {
  const { data } = await createAdminClient().from('ai_usage').select('cost_usd')
    .eq('tenant_id', tenantId).eq('provider', provider).gte('created_at', since).limit(100_000);
  return (data ?? []).reduce((s, r: any) => s + Number(r.cost_usd ?? 0), 0);
}

export async function creditStatus(tenantId: string, provider: AiProvider, config: Record<string, any> | undefined): Promise<CreditStatus> {
  const balance = typeof config?.creditBalanceUsd === 'number' ? config.creditBalanceUsd : null;
  const setAt: string | null = balance != null ? (config?.creditSetAt ?? null) : null;
  const now = Date.now();
  const [spentSince, last30d, last7d] = await Promise.all([
    setAt ? sumCost(tenantId, provider, setAt) : Promise.resolve(0),
    sumCost(tenantId, provider, new Date(now - 30 * 86_400_000).toISOString()),
    sumCost(tenantId, provider, new Date(now - 7 * 86_400_000).toISOString()),
  ]);
  const remaining = balance != null ? Math.max(0, balance - spentSince) : null;
  const perDay = last7d / 7;
  return {
    provider, balance, balanceSetAt: setAt, spentSince, remaining, last30d,
    daysLeft: remaining != null && perDay > 0.001 ? Math.floor(remaining / perDay) : null,
    exhaustedAt: config?.creditsExhaustedAt ?? null,
  };
}
