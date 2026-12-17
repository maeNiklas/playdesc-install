import { API_DOCS } from '@/lib/api-docs';
import { siteOrigin } from '@/lib/env';

/** GET /api/v1/docs – publik API-dokumentation (Markdown) att skicka till IT. Innehåller ingen nyckel. */
export function GET(req: Request) {
  const url = new URL(req.url);
  const docs = API_DOCS.replaceAll('{{BASE_URL}}', siteOrigin(url.origin));
  return new Response(docs, { headers: { 'content-type': 'text/markdown; charset=utf-8', 'cache-control': 'public, max-age=300' } });
}
