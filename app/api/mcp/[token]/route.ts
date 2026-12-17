import { siteOrigin } from '@/lib/env';
import { NextResponse } from 'next/server';
import { handleRpc } from '@/lib/mcp/server';
import { resolveMcpToken } from '@/lib/mcp/tokens';
import { TOOLS } from '@/lib/mcp/tools';

export const maxDuration = 300;
export const dynamic = 'force-dynamic';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, GET, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Mcp-Session-Id, Mcp-Protocol-Version',
};

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const auth = await resolveMcpToken(token);
  // 404 (inte 401): ett 401 får MCP-klienter att leta efter OAuth, men länken innehåller sin egen nyckel.
  if (!auth) return NextResponse.json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Invalid or revoked playdesc link. Create a new one under Settings → Claude & ChatGPT (MCP).' } }, { status: 404, headers: CORS });

  const body = await req.json().catch(() => null);
  if (!body) return NextResponse.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, { status: 400, headers: CORS });
  const url = new URL(req.url);
  const ctx = { tenant: auth.tenant, email: auth.email, origin: siteOrigin(`${url.protocol}//${url.host}`) };

  const messages = Array.isArray(body) ? body : [body];
  const replies = (await Promise.all(messages.map((m) => handleRpc(m, ctx, TOOLS)))).filter(Boolean);
  if (!replies.length) return new Response(null, { status: 202, headers: CORS });
  return NextResponse.json(Array.isArray(body) ? replies : replies[0], { headers: CORS });
}

export async function GET() {
  return new Response('playdesc MCP – use POST (Streamable HTTP).', { status: 405, headers: { ...CORS, Allow: 'POST' } });
}

export async function DELETE() {
  return new Response(null, { status: 200, headers: CORS });
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}
