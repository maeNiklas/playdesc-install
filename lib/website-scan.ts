import 'server-only';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

const MAX_PAGES = 7;
const MAX_HTML_BYTES = 800_000;
const MAX_TEXT_CHARS = 45_000;
const FETCH_TIMEOUT_MS = 10_000;

/** Ord i länkar som brukar leda till sidor om erbjudandet. Högre poäng först. */
const LINK_HINTS: [RegExp, number][] = [
  [/(produkt|product|tjanst|tjänst|service|losning|lösning|solution|erbjud|offer|platform|plattform|feature|funktion)/i, 5],
  [/(om-oss|omoss|about|company|foretag|företag|who-we-are|vilka-vi-ar)/i, 4],
  [/(kund|customer|case|referens|reference|success|resultat)/i, 4],
  [/(pris|price|pricing|plans|paket)/i, 3],
  [/(bransch|industr|segment|for-|för-)/i, 2],
];
const SKIP_LINK = /\.(pdf|jpe?g|png|gif|svg|webp|zip|mp4|mp3|docx?|xlsx?|pptx?)(\?|$)|\/(wp-admin|wp-login|login|signin|sign-in|cart|checkout|account|privacy|integritet|cookie|terms|villkor)/i;

export type ScannedPage = { url: string; title: string; text: string };

function isPrivateIp(ip: string): boolean {
  if (isIP(ip) === 6) {
    const v = ip.toLowerCase();
    if (v === '::1' || v === '::') return true;
    if (v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80')) return true;
    const mapped = v.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    return mapped ? isPrivateIp(mapped[1]) : false;
  }
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

/** Hämtar bara publika adresser – aldrig interna nätverk eller localhost. */
async function assertPublic(url: URL) {
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only http and https addresses can be scanned.');
  if (url.port && !['80', '443'].includes(url.port)) throw new Error('Only standard web ports can be scanned.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) throw new Error('That address is not public.');
  const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => { throw new Error(`Could not find ${host}.`); });
  if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) throw new Error('That address is not public.');
}

async function fetchHtml(start: URL): Promise<{ url: URL; html: string } | null> {
  let url = start;
  for (let hop = 0; hop < 4; hop++) {
    await assertPublic(url);
    const res = await fetch(url, {
      redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; PlaydescContextScanner/1.0)', Accept: 'text/html,application/xhtml+xml' },
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) return null;
      url = new URL(loc, url);
      continue;
    }
    if (!res.ok || !/html/i.test(res.headers.get('content-type') ?? '')) return null;
    const reader = res.body?.getReader();
    if (!reader) return null;
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (size < MAX_HTML_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.length;
    }
    reader.cancel().catch(() => {});
    return { url, html: new TextDecoder().decode(Buffer.concat(chunks)) };
  }
  return null;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', aring: 'å', auml: 'ä', ouml: 'ö', Aring: 'Å', Auml: 'Ä', Ouml: 'Ö', eacute: 'é', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };
function decode(s: string) {
  return s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') { const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) ? String.fromCodePoint(n) : m; }
    return ENTITIES[e] ?? m;
  });
}

function htmlToText(html: string) {
  const title = decode(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '').trim();
  const desc = decode(html.match(/<meta[^>]+name=["']description["'][^>]*content=["']([^"']*)["']/i)?.[1]
    ?? html.match(/<meta[^>]+content=["']([^"']*)["'][^>]*name=["']description["']/i)?.[1] ?? '').trim();
  const body = html
    .replace(/<(script|style|noscript|svg|template|iframe)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|li|h[1-6]|section|article|header|footer|tr|br)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  const text = decode(body).split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
  return { title, text: [desc, text].filter(Boolean).join('\n') };
}

function candidateLinks(html: string, base: URL) {
  const host = base.hostname.replace(/^www\./, '');
  const scored = new Map<string, number>();
  for (const m of html.matchAll(/<a\s[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    let u: URL;
    try { u = new URL(m[1], base); } catch { continue; }
    if (!['http:', 'https:'].includes(u.protocol) || u.hostname.replace(/^www\./, '') !== host) continue;
    u.hash = ''; u.search = '';
    const key = u.toString().replace(/\/$/, '');
    if (key === base.toString().replace(/\/$/, '') || SKIP_LINK.test(u.pathname)) continue;
    const hay = `${u.pathname} ${m[2].replace(/<[^>]+>/g, ' ')}`;
    let score = 0;
    for (const [re, pts] of LINK_HINTS) if (re.test(hay)) score += pts;
    if (u.pathname.split('/').filter(Boolean).length <= 1) score += 1;
    if (score > 0) scored.set(key, Math.max(scored.get(key) ?? 0, score));
  }
  return [...scored.entries()].sort((a, b) => b[1] - a[1]).map(([u]) => new URL(u));
}

export function normalizeWebsite(input: string) {
  const raw = input.trim();
  if (!raw) throw new Error('Enter the address of your website.');
  try { return new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`); } catch { throw new Error('That does not look like a web address.'); }
}

/** Läser startsidan och några av de mest relevanta undersidorna. */
export async function scanWebsite(start: URL): Promise<ScannedPage[]> {
  const home = await fetchHtml(start);
  if (!home) throw new Error(`Could not read ${start.hostname}. Check the address and that the site is public.`);
  const pages: ScannedPage[] = [{ url: home.url.toString(), ...htmlToText(home.html) }];
  const links = candidateLinks(home.html, home.url).slice(0, MAX_PAGES - 1);
  const results = await Promise.allSettled(links.map((l) => fetchHtml(l)));
  for (const r of results) if (r.status === 'fulfilled' && r.value) pages.push({ url: r.value.url.toString(), ...htmlToText(r.value.html) });
  let budget = MAX_TEXT_CHARS;
  return pages.map((p) => { const text = p.text.slice(0, Math.max(0, Math.min(budget, 12_000))); budget -= text.length; return { ...p, text }; })
    .filter((p) => p.text.length > 40);
}
