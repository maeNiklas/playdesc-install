import { NextResponse } from 'next/server';

// playdesc använder ingen OAuth för MCP – nyckeln ligger i URL:en. Svara tydligt "finns inte" på
// OAuth-upptäckt (t.ex. /.well-known/oauth-protected-resource) så att klienter som ChatGPT och Claude
// förstår att ingen inloggning krävs, i stället för att få inloggningssidan.
const notFound = () =>
  NextResponse.json({ error: 'not_found', error_description: 'This server does not use OAuth. The MCP URL contains its own key – choose “No authentication”.' }, {
    status: 404, headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' },
  });

export const dynamic = 'force-dynamic';
export const GET = notFound;
export const POST = notFound;
export function OPTIONS() {
  return new Response(null, { status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': '*' } });
}
