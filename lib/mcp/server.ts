import type { McpCtx } from './tools';

type Rpc = { jsonrpc: '2.0'; id?: string | number | null; method: string; params?: any };
export type ToolLike = { name: string; title: string; description: string; inputSchema: Record<string, unknown>; annotations?: Record<string, boolean>; run: (a: any, c: McpCtx) => Promise<unknown> };

const SUPPORTED = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

export async function handleRpc(msg: Rpc, ctx: McpCtx, tools: ToolLike[]) {
  const ok = (result: unknown) => ({ jsonrpc: '2.0', id: msg.id ?? null, result });
  const err = (code: number, message: string) => ({ jsonrpc: '2.0', id: msg.id ?? null, error: { code, message } });
  if (msg.id === undefined || msg.id === null) return null;

  switch (msg.method) {
    case 'initialize': {
      const asked = msg.params?.protocolVersion;
      return ok({
        protocolVersion: SUPPORTED.includes(asked) ? asked : SUPPORTED[1],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'playdesc', title: 'playdesc Opportunity Desk', version: '1.0.0' },
        instructions: `playdesc for ${ctx.tenant.name}. playdesc holds two SEPARATE things – never mix them up:
1) COMPANY REGISTER (list_companies, get_company, save_company, save_contact, set_signal_sourcing, configure_signal_sourcing, get_signal_sourcing): every company stored for ${ctx.tenant.name} – synced from the CRM, imported or saved – with ICP fit grade, country, industry and contacts. Most of these companies have NO signals. This is the list to research and monitor for new signals. When asked which companies to check, watch, research or look for signals on, answer from list_companies (e.g. filter by fit grade A/B), never from signal tools. Companies can be added to or removed from automatic web search for signals with set_signal_sourcing (the Signal Sourcing audience); get_signal_sourcing shows the setup and the audience.
2) SIGNALS (get_summary, get_hot_opportunities, list_signals, update_signal_status, add_signal): events already found and logged at companies (funding, hiring, leadership changes etc.) that give sales reps a reason to reach out now. Use these only for questions about signals that already exist.
Before researching, read get_context and get_listening_brief (it includes the customer's signal sensitivity – how strict to be). When you find a new event that passes it, ALWAYS log it with add_signal (save_company/save_contact only put the company in the Opportunity Desk as “added” – the actual event must be logged with add_signal) and set relevance (strong/medium/weak) against "What to listen for". Reply in the user's language.`,
      });
    }
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({ tools: tools.map(({ name, title, description, inputSchema, annotations }) => ({ name, title, description, inputSchema, ...(annotations ? { annotations } : {}) })) });
    case 'tools/call': {
      const tool = tools.find((t) => t.name === msg.params?.name);
      if (!tool) return err(-32602, `Unknown tool: ${msg.params?.name}`);
      try {
        const out: any = await tool.run(msg.params?.arguments ?? {}, ctx);
        const isError = Boolean(out && typeof out === 'object' && 'error' in out && Object.keys(out).length === 1);
        return ok({ content: [{ type: 'text', text: JSON.stringify(out, null, 2) }], structuredContent: out, isError });
      } catch (e: any) {
        return ok({ content: [{ type: 'text', text: 'Error: ' + String(e?.message ?? e) }], isError: true });
      }
    }
    case 'resources/list':
      return ok({ resources: [] });
    case 'prompts/list':
      return ok({ prompts: [] });
    default:
      return err(-32601, `Method not supported: ${msg.method}`);
  }
}
