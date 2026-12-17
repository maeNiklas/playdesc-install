import 'server-only';
import { getIntegrationWithSecret, markIntegration } from './integrations';
import { isCreditsExhausted, recordAiUsage, setCreditsExhausted, type AiUsage } from './ai-usage';

export const DEFAULT_MODELS = { openai: 'gpt-4.1-mini', anthropic: 'claude-sonnet-5-5' } as const;

export type WebSource = { url: string; title: string | null };
export type WebSearchResult = { text: string; sources: WebSource[] };
/** domains: sök bara på dessa webbplatser (t.ex. allabolag.se). */
export type SearchOpts = { domains?: string[] };
export type AiClient = {
  provider: 'openai' | 'anthropic'; label: string;
  complete(prompt: string, maxTokens?: number): Promise<string>;
  /** Svarar på en fråga med hjälp av leverantörens inbyggda webbsökning. */
  searchWeb(prompt: string, opts?: SearchOpts): Promise<WebSearchResult>;
  /** Modellen som faktiskt användes (kan vara standardmodellen om den sparade har pensionerats). */
  usedModel?: () => string;
};

function uniqueSources(list: WebSource[]) {
  const seen = new Set<string>();
  return list.filter((s) => s.url && !seen.has(s.url) && seen.add(s.url));
}

// Nyare Claude-modeller har webbsökning med dynamisk filtrering; äldre den grundläggande varianten.
export const anthropicSearchTool = (model: string) =>
  /fable|mythos|opus-5|opus-4-[678]|sonnet-5|sonnet-4-6/.test(model) ? 'web_search_20260209' : 'web_search_20250305';

// Modeller som har adaptivt tänkande och effort-parametern (4.6 och senare).
const anthropicThinks = (model: string) => /fable|mythos|opus-5|opus-4-[678]|sonnet-5|sonnet-4-6|haiku-5/.test(model);

export function aiClientFor(provider: 'openai' | 'anthropic', key: string, model?: string, onUsage?: (u: AiUsage) => void): AiClient {
  const report = (m: string, tokensIn: number, tokensOut: number, searches = 0) => { try { onUsage?.({ provider, model: m, tokensIn, tokensOut, searches }); } catch { /* ignoreras */ } };
  if (provider === 'openai') {
    return {
      provider, label: 'ChatGPT',
      async complete(prompt, maxTokens = 2000) {
        const r = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST', cache: 'no-store',
          headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: model || DEFAULT_MODELS.openai, max_completion_tokens: maxTokens, messages: [{ role: 'user', content: prompt }] }),
        });
        if (!r.ok) throw new Error(`OpenAI ${r.status}: ${(await r.text()).slice(0, 200)}`);
        const d = await r.json();
        report(String(d.model ?? model ?? DEFAULT_MODELS.openai), Number(d.usage?.prompt_tokens ?? 0), Number(d.usage?.completion_tokens ?? 0));
        return String(d.choices?.[0]?.message?.content ?? '');
      },
      async searchWeb(prompt, opts) {
        // Domänfiltret finns bara i web_search (inte i den äldre web_search_preview).
        const call = (tool: string) => fetch('https://api.openai.com/v1/responses', {
          method: 'POST', cache: 'no-store',
          headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: model || DEFAULT_MODELS.openai, tools: [{ type: tool, ...(opts?.domains?.length && tool === 'web_search' ? { filters: { allowed_domains: opts.domains } } : {}) }], input: prompt }),
        });
        let r = await call('web_search');
        if (r.status === 400) r = await call('web_search_preview');
        if (!r.ok) throw new Error(`OpenAI ${r.status}: ${(await r.text()).slice(0, 300)}`);
        const d = await r.json();
        report(String(d.model ?? model ?? DEFAULT_MODELS.openai), Number(d.usage?.input_tokens ?? 0), Number(d.usage?.output_tokens ?? 0),
          (d.output ?? []).filter((i: any) => i.type === 'web_search_call').length);
        const parts: string[] = [];
        const sources: WebSource[] = [];
        for (const item of d.output ?? []) {
          if (item.type !== 'message') continue;
          for (const c of item.content ?? []) {
            if (c.type !== 'output_text') continue;
            parts.push(String(c.text ?? ''));
            for (const a of c.annotations ?? []) if (a.type === 'url_citation') sources.push({ url: a.url, title: a.title ?? null });
          }
        }
        return { text: parts.join('\n\n').trim(), sources: uniqueSources(sources) };
      },
    };
  }
  // Om den sparade modellen har pensionerats (404 not_found) faller vi tillbaka på standardmodellen.
  let current = model || DEFAULT_MODELS.anthropic;
  async function post(body: (m: string) => Record<string, unknown>) {
    const send = (m: string) => fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', cache: 'no-store',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify(body(m)),
    });
    let r = await send(current);
    if (r.status === 404 && current !== DEFAULT_MODELS.anthropic) {
      const t = await r.text();
      if (!/model/i.test(t)) return new Response(t, { status: 404 });
      current = DEFAULT_MODELS.anthropic;
      r = await send(current);
    }
    return r;
  }
  return {
    provider, label: 'Claude', usedModel: () => current,
    async complete(prompt, maxTokens = 2000) {
      // Nyare modeller tänker alltid först (thinking-block före texten) och tänkandet räknas mot max_tokens.
      // Därför: läs alla text-block, låg effort för snabba skrivuppgifter, och extra utrymme för tänkandet.
      const thinks = (m: string) => anthropicThinks(m);
      const body = (m: string, extra: number) => ({
        model: m, max_tokens: maxTokens + (thinks(m) ? extra : 0), messages: [{ role: 'user', content: prompt }],
        ...(thinks(m) ? { output_config: { effort: 'low' } } : {}),
      });
      for (const extra of [8000, 24000]) {
        const r = await post((m) => body(m, extra));
        if (!r.ok) throw new Error(`Anthropic ${r.status}: ${(await r.text()).slice(0, 200)}`);
        const d = await r.json();
        report(current, Number(d.usage?.input_tokens ?? 0) + Number(d.usage?.cache_read_input_tokens ?? 0) + Number(d.usage?.cache_creation_input_tokens ?? 0), Number(d.usage?.output_tokens ?? 0));
        if (d.stop_reason === 'refusal') throw new Error('The AI declined this request.');
        const text = (d.content ?? []).filter((b: any) => b.type === 'text').map((b: any) => String(b.text ?? '')).join('');
        if (text.trim() && d.stop_reason !== 'max_tokens') return text;
        if (text.trim() && extra === 24000) return text;
      }
      throw new Error('The AI ran out of room before answering. Try again.');
    },
    async searchWeb(prompt, opts) {
      const messages: any[] = [{ role: 'user', content: prompt }];
      const parts: string[] = [];
      const sources: WebSource[] = [];
      for (let turn = 0; turn < 4; turn++) {
        const r = await post((m) => ({ model: m, max_tokens: 8000, messages, tools: [{ type: anthropicSearchTool(m), name: 'web_search', max_uses: 6, ...(opts?.domains?.length ? { allowed_domains: opts.domains } : {}) }] }));
        if (!r.ok) throw new Error(`Anthropic ${r.status}: ${(await r.text()).slice(0, 300)}`);
        const d = await r.json();
        report(current, Number(d.usage?.input_tokens ?? 0) + Number(d.usage?.cache_read_input_tokens ?? 0) + Number(d.usage?.cache_creation_input_tokens ?? 0), Number(d.usage?.output_tokens ?? 0),
          Number(d.usage?.server_tool_use?.web_search_requests ?? 0));
        for (const b of d.content ?? []) {
          if (b.type === 'text') {
            parts.push(String(b.text ?? ''));
            for (const c of b.citations ?? []) if (c.url) sources.push({ url: c.url, title: c.title ?? null });
          } else if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) {
            for (const res of b.content) if (res.type === 'web_search_result' && res.url) sources.push({ url: res.url, title: res.title ?? null });
          }
        }
        if (d.stop_reason === 'refusal') throw new Error('The AI declined this search.');
        if (d.stop_reason !== 'pause_turn') break;
        messages.push({ role: 'assistant', content: d.content });
      }
      return { text: parts.join('').trim(), sources: uniqueSources(sources) };
    },
  };
}

/**
 * Fel som betyder att leverantören inte kan svara just nu: slut på krediter/kvot, för många tokens
 * (rate limit), betalningsproblem eller överbelastning. Då provar vi den andra AI-leverantören.
 */
export function isOutOfCredits(e: unknown) {
  const m = String((e as any)?.message ?? e ?? '');
  return /\b(OpenAI|Anthropic) (402|429|529)\b/.test(m)
    || /insufficient_quota|exceeded your current quota|credit balance|billing|rate_limit|overloaded/i.test(m);
}

type Candidate = { provider: 'openai' | 'anthropic'; key: string; model?: string; stored: boolean; exhausted?: boolean };

/** AI-leverantörer i turordning: den senast sparade kopplingen först, sedan den andra, sist serverns Anthropic-nyckel. */
export async function aiCandidates(tenantId: string, prefer?: 'openai' | 'anthropic'): Promise<Candidate[]> {
  const [o, a] = await Promise.all([
    getIntegrationWithSecret(tenantId, { provider: 'openai' }),
    getIntegrationWithSecret(tenantId, { provider: 'anthropic' }),
  ]);
  const latest = await getIntegrationWithSecret(tenantId, { kind: 'ai' });
  const list: Candidate[] = [];
  if (o) list.push({ provider: 'openai', key: o.secret, model: o.config.model, stored: true, exhausted: Boolean(o.config.creditsExhaustedAt) });
  if (a) list.push({ provider: 'anthropic', key: a.secret, model: a.config.model, stored: true, exhausted: Boolean(a.config.creditsExhaustedAt) });
  else if (process.env.ANTHROPIC_API_KEY) list.push({ provider: 'anthropic', key: process.env.ANTHROPIC_API_KEY, model: process.env.ANTHROPIC_MODEL, stored: false });
  const first = prefer ?? latest?.provider;
  return list.sort((x, y) => Number(y.provider === first) - Number(x.provider === first));
}

/** Noterar på kopplingen i Settings att den saknade krediter och att den andra användes. */
async function noteFallback(tenantId: string, from: Candidate, to: Candidate, e: unknown) {
  if (!from.stored) return;
  const other = to.provider === 'openai' ? 'ChatGPT (OpenAI)' : 'Claude (Anthropic)';
  const msg = `${String((e as any)?.message ?? e).slice(0, 200)} – used ${other} instead (${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC).`;
  await markIntegration(tenantId, from.provider, { last_error: msg }).catch(() => {});
}

/**
 * AI-klient för en kund. Om båda leverantörerna är kopplade och den första har slut på krediter
 * eller tokens, görs samma anrop automatiskt med den andra.
 */
export async function getAi(tenantId: string): Promise<AiClient | null> {
  const list = await aiCandidates(tenantId);
  if (!list.length) return null;
  const onUsage = (u: AiUsage) => { void recordAiUsage(tenantId, u); };
  const clients = list.map((c) => ({ c, ai: aiClientFor(c.provider, c.key, c.model, onUsage) }));
  let active = 0;
  async function withFallback<T>(fn: (ai: AiClient) => Promise<T>): Promise<T> {
    let lastErr: unknown;
    for (let i = active; i < clients.length; i++) {
      try {
        const out = await fn(clients[i].ai);
        if (i !== active) active = i;
        // Fungerar igen efter påfyllning: rensa flaggan "slut på krediter".
        if (clients[i].c.exhausted && clients[i].c.stored) { clients[i].c.exhausted = false; void setCreditsExhausted(tenantId, clients[i].c.provider, false); }
        return out;
      } catch (e) {
        lastErr = e;
        if (clients[i].c.stored && isCreditsExhausted(e)) { clients[i].c.exhausted = true; void setCreditsExhausted(tenantId, clients[i].c.provider, true, String((e as any)?.message ?? e)); }
        if (!isOutOfCredits(e) || i === clients.length - 1) throw e;
        await noteFallback(tenantId, clients[i].c, clients[i + 1].c, e);
      }
    }
    throw lastErr;
  }
  return {
    get provider() { return clients[active].ai.provider; },
    get label() { return clients[active].ai.label; },
    complete: (prompt, maxTokens) => withFallback((ai) => ai.complete(prompt, maxTokens)),
    searchWeb: (prompt, opts) => withFallback((ai) => ai.searchWeb(prompt, opts)),
    usedModel: () => clients[active].ai.usedModel?.() ?? (clients[active].c.model || DEFAULT_MODELS[clients[active].c.provider]),
  } as AiClient;
}
