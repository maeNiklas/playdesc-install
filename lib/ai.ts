import 'server-only';
import { getIntegrationWithSecret } from './integrations';

export const DEFAULT_MODELS = { openai: 'gpt-4.1-mini', anthropic: 'claude-sonnet-5-5' } as const;

export type WebSource = { url: string; title: string | null };
export type WebSearchResult = { text: string; sources: WebSource[] };
export type AiClient = {
  provider: 'openai' | 'anthropic'; label: string;
  complete(prompt: string, maxTokens?: number): Promise<string>;
  /** Svarar på en fråga med hjälp av leverantörens inbyggda webbsökning. */
  searchWeb(prompt: string): Promise<WebSearchResult>;
  /** Modellen som faktiskt användes (kan vara standardmodellen om den sparade har pensionerats). */
  usedModel?: () => string;
};

function uniqueSources(list: WebSource[]) {
  const seen = new Set<string>();
  return list.filter((s) => s.url && !seen.has(s.url) && seen.add(s.url));
}

// Nyare Claude-modeller har webbsökning med dynamisk filtrering; äldre den grundläggande varianten.
const anthropicSearchTool = (model: string) =>
  /fable|mythos|opus-5|opus-4-[678]|sonnet-5|sonnet-4-6/.test(model) ? 'web_search_20260209' : 'web_search_20250305';

// Modeller som har adaptivt tänkande och effort-parametern (4.6 och senare).
const anthropicThinks = (model: string) => /fable|mythos|opus-5|opus-4-[678]|sonnet-5|sonnet-4-6|haiku-5/.test(model);

export function aiClientFor(provider: 'openai' | 'anthropic', key: string, model?: string): AiClient {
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
        return String(d.choices?.[0]?.message?.content ?? '');
      },
      async searchWeb(prompt) {
        const call = (tool: string) => fetch('https://api.openai.com/v1/responses', {
          method: 'POST', cache: 'no-store',
          headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: model || DEFAULT_MODELS.openai, tools: [{ type: tool }], input: prompt }),
        });
        let r = await call('web_search');
        if (r.status === 400) r = await call('web_search_preview');
        if (!r.ok) throw new Error(`OpenAI ${r.status}: ${(await r.text()).slice(0, 300)}`);
        const d = await r.json();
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
        if (d.stop_reason === 'refusal') throw new Error('The AI declined this request.');
        const text = (d.content ?? []).filter((b: any) => b.type === 'text').map((b: any) => String(b.text ?? '')).join('');
        if (text.trim() && d.stop_reason !== 'max_tokens') return text;
        if (text.trim() && extra === 24000) return text;
      }
      throw new Error('The AI ran out of room before answering. Try again.');
    },
    async searchWeb(prompt) {
      const messages: any[] = [{ role: 'user', content: prompt }];
      const parts: string[] = [];
      const sources: WebSource[] = [];
      for (let turn = 0; turn < 4; turn++) {
        const r = await post((m) => ({ model: m, max_tokens: 8000, messages, tools: [{ type: anthropicSearchTool(m), name: 'web_search', max_uses: 6 }] }));
        if (!r.ok) throw new Error(`Anthropic ${r.status}: ${(await r.text()).slice(0, 300)}`);
        const d = await r.json();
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

export async function getAi(tenantId: string): Promise<AiClient | null> {
  const i = await getIntegrationWithSecret(tenantId, { kind: 'ai' });
  if (i) return aiClientFor(i.provider as 'openai' | 'anthropic', i.secret, i.config.model);
  if (process.env.ANTHROPIC_API_KEY) return aiClientFor('anthropic', process.env.ANTHROPIC_API_KEY, process.env.ANTHROPIC_MODEL);
  return null;
}
