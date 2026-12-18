import 'server-only';
import { getIntegrationWithSecret, markIntegration } from './integrations';
import { createAdminClient } from './supabase/admin';

// LinkupAPI v2 (LinkedIn-data). Auth: header x-api-key. Alla LinkedIn-anrop går via ett anslutet
// LinkedIn-konto hos LinkupAPI (account_id) och har formen { account_id, action, params }.
const BASE = 'https://api.linkupapi.com/v2';

export type LinkupAccount = { id: string; name: string; email: string | null };
/** Personen bakom det anslutna LinkedIn-kontot (från LinkupAPI:s get_me). */
export type LinkedInSelf = { name: string; headline: string | null; url: string | null; picture: string | null };
export type LinkedInPerson = { name: string; title: string | null; location: string | null; linkedin_url: string | null };
export type LinkedInConversation = { id: string; name: string; headline: string | null; profileUrl: string | null; picture: string | null; text: string; at: string | null; fromMe: boolean; unread: boolean };
export type LinkedInMessage = { text: string; at: string | null; sender: string; fromMe: boolean };
export type LinkedInCompany = { name: string | null; description: string | null; industry: string | null; employees: number | null; website: string | null; linkedin_url: string | null };

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const num = (v: unknown) => {
  const n = typeof v === 'number' ? v : parseInt(String(v ?? '').replace(/[^\d]/g, ''), 10);
  return Number.isFinite(n) && n > 0 ? n : null;
};

export function linkupClient(apiKey: string, accountId?: string | null) {
  async function call(method: 'GET' | 'POST', path: string, body?: unknown) {
    const res = await fetch(BASE + path, {
      method, headers: { 'x-api-key': apiKey, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined, cache: 'no-store',
    });
    const text = await res.text();
    let json: any = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* inte JSON */ }
    if (!res.ok || json?.success === false || json?.status === 'error') {
      const msg = json?.message ?? json?.error?.message ?? json?.error ?? json?.detail ?? text.slice(0, 200);
      throw new Error(`LinkupAPI ${res.status}: ${typeof msg === 'string' ? msg : JSON.stringify(msg).slice(0, 200)}`);
    }
    return json?.data ?? json ?? {};
  }
  async function action(path: string, act: string, params: Record<string, unknown>) {
    if (!accountId) throw new Error('No LinkedIn account selected for LinkupAPI. Connect one at LinkupAPI and choose it under Settings → Integrations.');
    const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length)));
    return call('POST', path, { account_id: accountId, action: act, params: clean });
  }

  return {
    /** Kreditsaldot för nyckeln. unlimited = kontoplan utan kreditgräns för LinkedIn-anrop. */
    async credits(): Promise<{ credits: number | null; unlimited: boolean }> {
      const d = await call('GET', '/credits');
      const n = Number(d.credits ?? d.balance ?? d.remaining);
      return { credits: Number.isFinite(n) ? n : null, unlimited: d.unlimited_usage === true };
    },
    /** LinkedIn-konton som är anslutna till nyckeln. Används bara för att hitta rätt konto – listan sparas inte. */
    async listAccounts(): Promise<LinkupAccount[]> {
      const d = await call('GET', '/accounts?limit=100&offset=0');
      const items: any[] = d.items ?? d.accounts ?? (Array.isArray(d) ? d : []);
      return items
        .filter((a) => !a.platform || a.platform === 'linkedin')
        .map((a) => {
          const email = str(a.account_name)?.includes('@') ? str(a.account_name)!.toLowerCase() : str(a.email)?.toLowerCase() ?? null;
          return {
            id: String(a.account_id ?? a.id ?? ''),
            email,
            name: String(a.display_name ?? a.name ?? a.full_name ?? a.account_name ?? a.email ?? a.account_id ?? a.id ?? ''),
          };
        }).filter((a) => a.id);
    },
    /** Profilen för personen som äger det valda LinkedIn-kontot. */
    async getMe(): Promise<LinkedInSelf> {
      const d = await action('/profiles', 'get_me', {});
      const p = d.profile ?? d;
      const name = [str(p?.first_name), str(p?.last_name)].filter(Boolean).join(' ') || str(p?.name) || str(p?.full_name) || 'LinkedIn account';
      const pid = str(p?.public_id) ?? str(p?.public_identifier);
      return {
        name, headline: str(p?.headline),
        url: str(p?.profile_url) ?? (pid ? `https://www.linkedin.com/in/${pid}/` : null),
        picture: str(p?.profile_picture_url) ?? str(p?.picture),
      };
    },
    async searchPeople(p: { companyUrl?: string | null; companyName?: string | null; title?: string | null; keyword?: string | null; total?: number }): Promise<LinkedInPerson[]> {
      const d = await action('/profiles', 'search_people', {
        company_url: p.companyUrl ? [p.companyUrl] : undefined,
        company_name: p.companyUrl ? undefined : p.companyName,
        title: p.title, keyword: p.keyword, total_results: p.total ?? 10,
      });
      const rows: any[] = d.results ?? d.profiles ?? d.people ?? (Array.isArray(d) ? d : []);
      return rows.map((r) => {
        const name = str(r.name) ?? str(r.full_name) ?? ([str(r.first_name), str(r.last_name)].filter(Boolean).join(' ') || null);
        const pid = str(r.public_identifier) ?? str(r.identifier) ?? str(r.public_id);
        return {
          name: name ?? 'Unknown',
          title: str(r.headline) ?? str(r.job_title) ?? str(r.title) ?? str(r.occupation) ?? str(r.position),
          location: str(r.location) ?? str(r.geo_location),
          linkedin_url: str(r.profile_url) ?? str(r.linkedin_url) ?? str(r.url) ?? (pid ? `https://www.linkedin.com/in/${pid}/` : null),
        };
      }).filter((r) => r.name !== 'Unknown' || r.linkedin_url);
    },
    async searchCompanies(keyword: string, total = 5): Promise<LinkedInCompany[]> {
      const d = await action('/profiles', 'search_companies', { keyword, total_results: total });
      const rows: any[] = d.companies ?? d.results ?? (Array.isArray(d) ? d : []);
      return rows.map(toCompany);
    },
    /** Profil + om vi redan är kontakter (1:a gradens). connected = null om LinkupAPI inte säger något. */
    async getProfile(profileUrl: string) {
      const d = await action('/profiles', 'get', { profile_url: profileUrl });
      const p = d.profile ?? d;
      return { connected: connectionState(p), name: str(p?.name) ?? str(p?.full_name), headline: str(p?.headline) };
    },
    /** Hela profilen (förkortad) – för genomgång före kontakt. */
    async getProfileDetails(profileUrl: string) {
      const d = await action('/profiles', 'get', { profile_url: profileUrl });
      const p = d.profile ?? d;
      return { connected: connectionState(p), raw: slimProfile(p) };
    },
    /** Antal 1:a gradens kontakter på kontot (LinkedIn räknar dem; vi hämtar bara en post). */
    async connectionCount(): Promise<number | null> {
      const d = await action('/network', 'list_connections', { count: 1 });
      const n = Number(d.total_available_results ?? d.total);
      return Number.isFinite(n) ? n : null;
    },
    /** De senast tillagda 1:a gradens kontakterna (LinkedIn listar nyast först). */
    async recentConnections(count = 40): Promise<{ name: string; title: string | null; profileUrl: string | null; picture: string | null }[]> {
      const d = await action('/network', 'list_connections', { count });
      const rows: any[] = d.connections ?? d.results ?? [];
      return rows.map((r) => ({ name: str(r.name) ?? 'LinkedIn member', title: str(r.job_title) ?? str(r.headline), profileUrl: str(r.profile_url), picture: str(r.profile_picture) }));
    },
    /** Skickar kontaktförfrågan, valfritt med en notering (max 300 tecken). */
    async invite(profileUrl: string, note?: string | null) {
      return action('/network', 'invite', { profile_url: profileUrl, message: note ? note.slice(0, 300) : undefined });
    },
    async sendMessage(profileUrl: string, text: string) {
      return action('/messages', 'send', { profile_url: profileUrl, message_text: text });
    },
    /** Konversationer i LinkedIn-inkorgen, nyast först. Läser bara – markerar inget som läst. */
    async listInbox(p: { count?: number; cursor?: string | null; unreadOnly?: boolean } = {}): Promise<{ items: LinkedInConversation[]; nextCursor: string | null }> {
      const d = await action('/messages', 'list_inbox', { count: p.count ?? 25, cursor: p.cursor ?? undefined, category: p.unreadOnly ? 'UNREAD' : undefined });
      const rows: any[] = d.conversations ?? d.items ?? (Array.isArray(d) ? d : []);
      return {
        nextCursor: str(d.next_cursor),
        items: rows.map((r) => ({
          id: String(r.conversation_id ?? r.id ?? ''),
          name: str(r.participant?.name) ?? 'LinkedIn member',
          headline: str(r.participant?.headline),
          profileUrl: str(r.participant?.profile_url),
          picture: str(r.participant?.profile_picture),
          text: str(r.last_message?.text) ?? '',
          at: Number(r.last_message?.time) ? new Date(Number(r.last_message.time)).toISOString() : null,
          fromMe: r.last_message?.sender?.is_me === true,
          unread: Number(r.unread) > 0,
        })).filter((c) => c.id),
      };
    },
    /** Meddelandena i en konversation (äldst först). Markerar inte som läst på LinkedIn. */
    async getConversation(conversationId: string, count = 40): Promise<LinkedInMessage[]> {
      const d = await action('/messages', 'get_conversation', { conversation_id: conversationId, count });
      const rows: any[] = d.messages ?? [];
      return rows.map((m) => ({
        text: str(m.text) ?? (m.has_attachments ? '📎 Attachment' : ''),
        at: Number(m.timestamp) ? new Date(Number(m.timestamp)).toISOString() : null,
        sender: str(m.sender) ?? [str(m.sender_info?.first_name), str(m.sender_info?.last_name)].filter(Boolean).join(' '),
        fromMe: m.sender_info?.is_me === true,
      })).sort((a, b) => String(a.at).localeCompare(String(b.at)));
    },
    /** Svarar i en befintlig konversation (1:1 eller grupp). */
    async replyInConversation(conversationId: string, text: string) {
      return action('/messages', 'send', { conversation_id: conversationId, message_text: text });
    },
    async getCompany(companyUrl: string): Promise<LinkedInCompany> {
      const d = await action('/profiles', 'get_company', { company_url: companyUrl });
      return toCompany(d.company ?? d);
    },
  };
}

function toCompany(r: any): LinkedInCompany {
  return {
    name: str(r?.name) ?? str(r?.company_name),
    description: str(r?.description) ?? str(r?.about) ?? str(r?.tagline),
    industry: str(r?.industry) ?? (Array.isArray(r?.industries) ? str(r.industries[0]) : null) ?? str(r?.sector),
    employees: num(r?.employee_count ?? r?.staff_count ?? r?.employees ?? r?.company_size_on_linkedin),
    website: str(r?.website) ?? str(r?.website_url) ?? str(r?.domain),
    linkedin_url: str(r?.linkedin_url) ?? str(r?.company_url) ?? str(r?.url) ?? str(r?.profile_url),
  };
}

export async function getLinkup(tenantId: string) {
  const i = await getIntegrationWithSecret(tenantId, { provider: 'linkupapi' });
  if (!i) return null;
  const client = linkupClient(i.secret, i.config.accountId ?? null);
  return {
    ...client,
    accountId: (i.config.accountId as string | undefined) ?? null,
    fail: (e: unknown) => markIntegration(tenantId, 'linkupapi', { last_error: String((e as any)?.message ?? e).slice(0, 300) }),
    ok: () => markIntegration(tenantId, 'linkupapi', { last_error: null, last_sync_at: new Date().toISOString() }),
  };
}

/**
 * Antal LinkedIn-kontakter, sparat i integrationens config i högst 12 timmar så att LinkedIn inte frågas vid varje sidvisning.
 * Returnerar senast kända värde om LinkupAPI inte svarar.
 */
export async function linkedInConnectionCount(tenantId: string): Promise<{ count: number; at: string } | null> {
  const db = createAdminClient();
  const { data } = await db.from('tenant_integrations').select('config').eq('tenant_id', tenantId).eq('provider', 'linkupapi').maybeSingle();
  if (!data) return null;
  const config: Record<string, any> = { ...((data.config as any) ?? {}) };
  const cached = config.connections as { count: number; at: string } | undefined;
  if (cached && Date.now() - Date.parse(cached.at) < 12 * 3600_000) return cached;
  const li = await getLinkup(tenantId);
  if (!li) return cached ?? null;
  try {
    const n = await Promise.race([li.connectionCount(), new Promise<null>((r) => setTimeout(() => r(null), 6000))]);
    if (n == null) return cached ?? null;
    config.connections = { count: n, at: new Date().toISOString() };
    await db.from('tenant_integrations').update({ config }).eq('tenant_id', tenantId).eq('provider', 'linkupapi');
    return config.connections;
  } catch {
    return cached ?? null;
  }
}

/** Tolkar LinkupAPI:s olika sätt att ange kontaktgrad. true = 1:a gradens kontakt. */
export function connectionState(p: any): boolean | null {
  if (!p || typeof p !== 'object') return null;
  for (const k of ['is_connection', 'is_connected', 'connected', 'is_first_degree']) if (typeof p[k] === 'boolean') return p[k];
  for (const k of ['connection_degree', 'network_distance', 'distance', 'degree', 'connection', 'member_distance', 'relationship']) {
    const v = p[k];
    if (v === undefined || v === null) continue;
    const t = String(typeof v === 'object' ? v.value ?? v.distance ?? JSON.stringify(v) : v).toUpperCase();
    if (/(^|[^0-9])1($|[^0-9])|FIRST|DISTANCE_1|1ST|CONNECTED/.test(t) && !/NOT_CONNECTED|OUT_OF_NETWORK/.test(t)) return true;
    if (/2|3|SECOND|THIRD|DISTANCE_2|DISTANCE_3|2ND|3RD|OUT_OF_NETWORK|NOT_CONNECTED/.test(t)) return false;
  }
  return null;
}

/** Behåller det som är relevant inför en kontakt och kortar ner långa listor/texter. */
function slimProfile(p: any, depth = 0): any {
  if (p == null) return null;
  if (typeof p === 'string') return p.length > 600 ? p.slice(0, 600) + '…' : p;
  if (typeof p !== 'object') return p;
  if (depth > 3) return undefined;
  if (Array.isArray(p)) return p.slice(0, 5).map((x) => slimProfile(x, depth + 1));
  const skip = /image|picture|photo|banner|logo|urn|tracking|entity|_id$|^id$|background/i;
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(p)) {
    if (skip.test(k)) continue;
    const s = slimProfile(v, depth + 1);
    if (s !== undefined && s !== null && s !== '' && !(Array.isArray(s) && !s.length)) out[k] = s;
  }
  return out;
}

/**
 * Väljer DET konto som ska kopplas: ett uttryckligen angivet (id eller e-post), annars kontot som har
 * samma e-post som den som kopplar, annars det enda om det bara finns ett. Hämtar personens namn.
 */
export async function resolveLinkupAccount(apiKey: string, wanted: string, userEmail: string) {
  const accounts = await linkupClient(apiKey).listAccounts();
  if (!accounts.length) throw new Error('The key works, but no LinkedIn account is connected at LinkupAPI yet. Connect yours at app.linkupapi.com first.');
  const w = wanted.trim().toLowerCase();
  const chosen = w
    ? accounts.find((a) => a.id.toLowerCase() === w || a.email === w)
    : accounts.find((a) => a.email === userEmail.toLowerCase()) ?? (accounts.length === 1 ? accounts[0] : undefined);
  if (!chosen) {
    throw new Error(w
      ? `No LinkedIn account “${wanted.trim()}” is connected to this LinkupAPI key.`
      : `Several LinkedIn accounts are connected to this LinkupAPI key and none uses ${userEmail}. Enter the email of the LinkedIn account to use.`);
  }
  const me = await linkupClient(apiKey, chosen.id).getMe();
  return {
    config: { accountId: chosen.id, accountEmail: chosen.email, profile: me },
    account: `${me.name}${chosen.email ? ` (${chosen.email})` : ''}`,
  };
}
