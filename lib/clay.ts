import 'server-only';
import { randomBytes } from 'node:crypto';
import { getIntegrationWithSecret } from './integrations';
import { createAdminClient } from './supabase/admin';

/** Validerar en Clay-tabells webhook-URL ("Import data from Webhook") och en valfri auth-token. */
export function parseClayWebhook(rawUrl: string, rawToken: string): { url: string; token: string | null } | { error: string } {
  let u: URL;
  try { u = new URL(rawUrl.trim()); } catch { return { error: 'Paste the full webhook URL from your Clay table.' }; }
  if (u.protocol !== 'https:') return { error: 'The Clay webhook URL must start with https://' };
  if (!/(^|\.)clay\.(com|run)$/i.test(u.hostname)) return { error: 'That does not look like a Clay webhook URL (it should be on clay.com).' };
  const token = rawToken.trim();
  return { url: u.toString(), token: token || null };
}

type ClaySecret = { mode: 'api'; apiKey: string } | { mode: 'webhook'; url: string; token: string | null };
function claySecret(secret: string): ClaySecret {
  try {
    const j = JSON.parse(secret);
    if (j?.apiKey) return { mode: 'api', apiKey: j.apiKey };
    if (j?.url) return { mode: 'webhook', url: j.url, token: j.token ?? null };
  } catch { /* äldre format */ }
  return /^https?:\/\//.test(secret) ? { mode: 'webhook', url: secret, token: null } : { mode: 'api', apiKey: secret };
}

/* ---------- Clay Public API (https://developers.clay.com) ---------- */
const CLAY_API = 'https://api.clay.com/public/v0';

async function clayApi<T = any>(apiKey: string, path: string, init?: { method?: string; body?: unknown }): Promise<{ status: number; data: T }> {
  const res = await fetch(`${CLAY_API}${path}`, {
    method: init?.method ?? 'GET',
    headers: { 'clay-api-key': apiKey, ...(init?.body ? { 'Content-Type': 'application/json' } : {}) },
    body: init?.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(20000),
    cache: 'no-store',
  });
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { message: text.slice(0, 200) }; }
  if (res.status === 401 || res.status === 403) {
    const why = data?.message ? ` – Clay says: “${String(data.message).slice(0, 160)}”` : '';
    throw new Error(res.status === 401
      ? `Clay did not accept the API key (401${why}). Create the key under Clay → API and CLI → API keys (not the older Settings → API key).`
      : `The API key works but is not allowed to do this (403${why}). Give the key the Public API scope, or check that your Clay plan includes the Public API.`);
  }
  if (res.status === 429) throw new Error('Clay is rate limiting right now – try again in a minute.');
  if (res.status >= 400) throw new Error(data?.message ? `Clay: ${data.message}` : `Clay answered ${res.status}`);
  return { status: res.status, data };
}

export type ClayCredits = { balance: number; actions: number | null; message: string | null; userLimit: number | null; userLeft: number | null };

/** Kreditsaldot för arbetsytan som nyckeln hör till (GET /credits/balance). Kostar inga krediter. */
export async function clayCredits(apiKey: string): Promise<ClayCredits> {
  // Dokumentationen anger både rubriken clay-api-key och Bearer – prova båda.
  let data: any;
  try { data = (await clayApi(apiKey, '/credits/balance')).data; } catch (e) {
    const r = await fetch(`${CLAY_API}/credits/balance`, { headers: { Authorization: `Bearer ${apiKey}` }, cache: 'no-store', signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw e;
    data = await r.json();
  }
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return {
    balance: n(data?.balance) ?? 0, actions: n(data?.action_execution_balance), message: typeof data?.display_message === 'string' ? data.display_message : null,
    userLimit: n(data?.user?.limit), userLeft: n(data?.user?.balance),
  };
}

export type ClayRoutine = { id: string; name: string; inputs: string[] };
export type LookupKind = 'email' | 'linkedin' | 'phone';
const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '');

/** "t_abc", "function:t_abc" eller en Clay-URL som innehåller t_abc → "function:t_abc". */
export function clayFunctionId(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  if (/^(function|workflow):[A-Za-z0-9_-]+$/.test(v)) return v;
  const m = v.match(/\b(t_[A-Za-z0-9]+)\b/);
  return m ? `function:${m[1]}` : null;
}

/** Clays körnings-API kräver "function:t_…" – listningen ger ibland bara "t_…". */
export function routinePath(id: string) {
  const v = id.trim().replace(/[^A-Za-z0-9:_-]/g, '');
  return /^(function|workflow):/.test(v) ? v : `function:${v}`;
}

type RoutineRow = { id: string; name: string; input_schema?: any; is_runnable?: boolean };
const toRoutine = (r: RoutineRow): ClayRoutine => ({ id: routinePath(r.id), name: r.name, inputs: Object.keys(r.input_schema?.properties ?? {}) });

/** Testar nyckeln och väljer funktionerna för e-post ("Work Email") och LinkedIn-URL. Angivna ID:n vinner. */
export async function connectClayApi(apiKey: string, ids: { email?: string | null; linkedin?: string | null; people?: string | null; phone?: string | null } = {}) {
  const me = await clayApi(apiKey, '/me');
  const account: string = me.data?.workspace?.name ?? me.data?.workspace?.id ?? 'Clay';
  const all: RoutineRow[] = [];
  let cursor: string | undefined;
  let discovery = true;
  try {
    for (let i = 0; i < 10; i++) {
      const r = await clayApi(apiKey, `/routines?type=function&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      all.push(...(r.data?.data ?? []));
      cursor = r.data?.cursor; if (!cursor) break;
    }
  } catch {
    // Listning av funktioner (beta) är inte påslagen i alla workspaces – då krävs funktionens ID.
    discovery = false;
  }
  const runnable = all.filter((r) => r.is_runnable !== false);
  const byId = (id: string, fallbackName: string): ClayRoutine => {
    const hit = all.find((r) => r.id === id || `function:${r.id}` === id);
    return hit ? { ...toRoutine(hit), id } : { id, name: fallbackName, inputs: [] };
  };
  const autoEmail = runnable.find((r) => norm(r.name) === 'workemail') ?? runnable.find((r) => /work ?email/i.test(r.name))
    ?? runnable.find((r) => /find email|email finder/i.test(r.name));
  const autoLinkedin = runnable.find((r) => /linkedin (url|profile)|find linkedin|profile url/i.test(r.name))
    ?? runnable.find((r) => norm(r.name) === 'enrichperson');
  const autoPeople = runnable.find((r) => /find people|people at company|find contacts|find employees/i.test(r.name));
  const autoPhone = runnable.find((r) => norm(r.name) === 'mobilephonenumber') ?? runnable.find((r) => /mobile|phone number|find phone/i.test(r.name));
  return {
    account, discovery,
    phoneRoutine: ids.phone ? byId(ids.phone, 'Mobile Phone Number') : autoPhone ? toRoutine(autoPhone) : null,
    peopleRoutine: ids.people ? byId(ids.people, 'Find People at Company') : autoPeople ? toRoutine(autoPeople) : null,
    routine: ids.email ? byId(ids.email, 'Work Email') : autoEmail ? toRoutine(autoEmail) : null,
    linkedinRoutine: ids.linkedin ? byId(ids.linkedin, 'Find LinkedIn profile') : autoLinkedin ? toRoutine(autoLinkedin) : null,
    routines: runnable.map((r) => ({ id: r.id, name: r.name })).slice(0, 60),
  };
}

type Person = {
  full_name: string; first_name: string; last_name: string; title: string; email: string; linkedin_url: string;
  company_name: string; company_domain: string; company_linkedin_url: string;
};

/** Mappar playdesc-fält till funktionens inputnamn (t.ex. "Full Name", "Company Domain", "Social Profile URL", "Email"). */
function routineInputs(inputs: string[], p: Person, kind: LookupKind): Record<string, string> {
  const names = inputs.length ? inputs : kind === 'email'
    ? ['Full Name', 'Company Domain', 'Company Social Profile URL', 'Social Profile URL', 'Company Name']
    : kind === 'phone' ? DEFAULT_PHONE_ROUTINE.inputs
    : ['Full Name', 'Company Name', 'Company Domain', 'Email', 'Work Email'];
  const out: Record<string, string> = {};
  for (const name of names) {
    const k = norm(name);
    let v = '';
    if (k.includes('company') || k.includes('organization') || k.includes('account')) {
      if (/linkedin|social|profile|url/.test(k) && !/website|domain/.test(k)) v = p.company_linkedin_url;
      else if (/domain|website/.test(k)) v = p.company_domain;
      else if (/name|identifier/.test(k)) v = /identifier/.test(k) ? (p.company_domain || p.company_name) : p.company_name;
    } else if (/personalemail/.test(k)) v = '';
    else if (/email/.test(k)) v = p.email;
    else if (/domain|website/.test(k)) v = p.company_domain;
    else if (/linkedin|social|profileurl|contacturl/.test(k)) v = p.linkedin_url;
    else if (/firstname/.test(k)) v = p.first_name;
    else if (/lastname/.test(k)) v = p.last_name;
    else if (/fullname|^name$|contactname|personname/.test(k)) v = p.full_name;
    else if (/title/.test(k)) v = p.title;
    if (v) out[name] = v;
  }
  return out;
}

const LI_RE = /(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/in\/([A-Za-z0-9\-_%.]+)/i;
/** Plockar ut en personlig LinkedIn-profil (linkedin.com/in/...) ur Clays svar. */
export function extractLinkedin(payload: unknown): string | null {
  const m = (typeof payload === 'string' ? payload : JSON.stringify(payload ?? '')).match(LI_RE);
  return m ? `https://www.linkedin.com/in/${m[1].replace(/\/$/, '')}` : null;
}
export const extractLookup = (kind: LookupKind, payload: unknown) => (kind === 'email' ? extractEmail(payload)?.toLowerCase() ?? null : kind === 'phone' ? extractPhone(payload) : extractLinkedin(payload));
const extract = extractLookup;

/** Clays inbyggda "Mobile Phone Number" (kan ersättas med eget funktions-ID i inställningarna). */
export const DEFAULT_PHONE_ROUTINE: ClayRoutine = { id: 'function:t_0tl2mksEY2mRAFhHyWV', name: 'Mobile Phone Number', inputs: ['Social Profile URL', 'Full Name', 'Company Name', 'Company Domain', 'Work Email'] };

const PHONE_KEYS = /(mobile|phone|cell|telephone|tel)/;
const cleanPhone = (v: string) => {
  const s = v.trim();
  const digits = s.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 16 || /@|https?:/i.test(s)) return null;
  return s.replace(/[^\d+()\s-]/g, '').replace(/\s+/g, ' ').trim();
};
/** Plockar ut ett telefonnummer (helst mobil) ur Clays svar. */
export function extractPhone(payload: unknown): string | null {
  if (typeof payload === 'string') { try { payload = JSON.parse(payload); } catch { return cleanPhone(payload as string); } }
  const found: { v: string; mobile: boolean }[] = [];
  const seen = new Set<unknown>();
  const walk = (v: unknown, depth: number) => {
    if (!v || typeof v !== 'object' || seen.has(v) || depth > 6) return;
    seen.add(v);
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      const nk = norm(k);
      if (PHONE_KEYS.test(nk) && (typeof val === 'string' || typeof val === 'number')) {
        const ph = cleanPhone(String(val));
        if (ph) found.push({ v: ph, mobile: /mobile|cell/.test(nk) });
      } else if (PHONE_KEYS.test(nk) && Array.isArray(val)) {
        for (const x of val) if (typeof x === 'string') { const ph = cleanPhone(x); if (ph) found.push({ v: ph, mobile: /mobile|cell/.test(nk) }); }
        walk(val, depth + 1);
      } else walk(val, depth + 1);
    }
  };
  walk(payload, 0);
  return (found.find((f) => f.mobile) ?? found[0])?.v ?? null;
}

type RunOutcome = { value: string | null; response: unknown; error?: string };

/** Hämtar resultatet för en Clay-körning. null = inte klar ännu. */
async function clayRunResult(apiKey: string, runId: string, kind: LookupKind): Promise<RunOutcome | null> {
  const r = await clayApi(apiKey, `/routines/run/${encodeURIComponent(runId)}/results?limit=10`);
  if (r.status === 202 || r.data?.status !== 'complete') return null;
  const item = (r.data?.data ?? [])[0];
  if (!item) return { value: null, response: r.data };
  if (item.status === 'failed') return { value: null, response: item, error: item.error?.message ?? 'Clay could not run the function' };
  return { value: extract(kind, item.result ?? {}), response: item.result ?? {} };
}

const statusCols = (kind: LookupKind) => (kind === 'email'
  ? { status: 'email_lookup_status', at: 'email_lookup_at', field: 'email' }
  : kind === 'phone' ? { status: 'phone_lookup_status', at: 'phone_lookup_at', field: 'phone' }
  : { status: 'linkedin_lookup_status', at: 'linkedin_lookup_at', field: 'linkedin_url' });

/** Sparar resultatet: värdet på kontakten (om fältet är tomt) och status för knappen. */
export async function finishLookup(tenantId: string, contactId: string, token: string, kind: LookupKind, res: RunOutcome) {
  const db = createAdminClient();
  const now = new Date().toISOString();
  const value = res.value;
  const status = value ? 'found' : res.error ? 'error' : 'not_found';
  const col = statusCols(kind);
  await db.from('email_lookups').update({ status, value, email: kind === 'email' ? value : null, completed_at: now, response: res.response as any, error: res.error ?? null }).eq('token', token);
  const { data: c } = await db.from('contacts').select('email, linkedin_url, phone, title, company:companies(name)').eq('id', contactId).eq('tenant_id', tenantId).maybeSingle();
  const current = c ? (c as any)[col.field] : 'x';
  // Clay skickar ofta med personens nuvarande titel – den sparas också.
  const co = c ? ((Array.isArray((c as any).company) ? (c as any).company[0] : (c as any).company) as { name?: string } | null) : null;
  const title = c && !res.error ? extractTitle(res.response, co?.name ?? '') : null;
  await db.from('contacts').update({ ...(value && !current ? { [col.field]: value } : {}), ...(title && title !== (c as any)?.title ? { title } : {}), [col.status]: status === 'error' ? 'not_found' : status, [col.at]: now })
    .eq('id', contactId).eq('tenant_id', tenantId);
  return { status, value };
}

/** Kollar en pågående Clay-körning för en kontakt (anropas medan knappen väntar). */
export async function checkClayLookup(tenantId: string, contactId: string, kind: LookupKind = 'email') {
  const db = createAdminClient();
  const { data: l } = await db.from('email_lookups').select('token, run_id, status, requested_at')
    .eq('tenant_id', tenantId).eq('contact_id', contactId).eq('kind', kind).order('requested_at', { ascending: false }).limit(1).maybeSingle();
  if (!l || l.status !== 'pending' || !l.run_id) return { status: l?.status ?? 'none', value: null as string | null };
  const intg = await getIntegrationWithSecret(tenantId, { provider: 'clay' });
  if (!intg) return { status: 'pending', value: null };
  const sec = claySecret(intg.secret);
  if (sec.mode !== 'api') return { status: 'pending', value: null };
  try {
    const res = await clayRunResult(sec.apiKey, l.run_id, kind);
    if (!res) {
      if (Date.now() - new Date(l.requested_at).getTime() > 30 * 60 * 1000) return finishLookup(tenantId, contactId, l.token, kind, { value: null, response: null, error: 'Clay did not finish within 30 minutes' });
      return { status: 'pending', value: null };
    }
    return finishLookup(tenantId, contactId, l.token, kind, res);
  } catch (e: any) {
    return { status: 'pending', value: null, error: String(e?.message ?? e).slice(0, 200) };
  }
}

const splitName = (full: string) => {
  const parts = full.trim().split(/\s+/);
  return { first: parts[0] ?? '', last: parts.length > 1 ? parts.slice(1).join(' ') : '' };
};

/** Ber Clay hitta e-post eller LinkedIn-URL för en person (API-nyckel: kör funktionen; webhook: skicka till tabellen). */
export async function requestFromClay(tenantId: string, contactId: string, kind: LookupKind, origin: string, requestedBy: string) {
  const intg = await getIntegrationWithSecret(tenantId, { provider: 'clay' });
  if (!intg) return { error: 'Clay is not connected. An admin can connect it under Settings → Integrations.' };
  const db = createAdminClient();
  const { data: c } = await db.from('contacts')
    .select('id, full_name, title, email, phone, linkedin_url, company:companies(name, domain, linkedin_url)')
    .eq('id', contactId).eq('tenant_id', tenantId).maybeSingle();
  if (!c) return { error: 'Contact not found.' };
  if (kind === 'email' && c.email) return { error: 'This person already has an email address.' };
  if (kind === 'linkedin' && c.linkedin_url) return { error: 'This person already has a LinkedIn profile.' };
  if (kind === 'phone' && c.phone) return { error: 'This person already has a phone number.' };
  const company = (Array.isArray(c.company) ? c.company[0] : c.company) as { name?: string; domain?: string; linkedin_url?: string } | null;
  if (kind === 'email' && !c.linkedin_url && !company?.domain && !company?.name) return { error: 'Clay needs a LinkedIn profile or a company domain to find the email.' };
  if (kind === 'phone' && !c.linkedin_url && !c.email && !(c.full_name && (company?.domain || company?.name))) return { error: 'Clay needs a LinkedIn profile, an email, or a name and a company to find the phone number.' };
  if (kind === 'linkedin' && !c.email && !(c.full_name && (company?.domain || company?.name))) return { error: 'Clay needs an email, or a name and a company, to find the LinkedIn profile.' };

  const token = randomBytes(24).toString('hex');
  const now = new Date().toISOString();
  const col = statusCols(kind);
  const { error } = await db.from('email_lookups').insert({ tenant_id: tenantId, contact_id: contactId, token, provider: 'clay', kind, requested_by: requestedBy });
  if (error) return { error: error.message };

  const sec = claySecret(intg.secret);
  const name = splitName(c.full_name ?? '');
  const person: Person = {
    full_name: c.full_name ?? '', first_name: name.first, last_name: name.last, title: c.title ?? '',
    email: c.email ?? '', linkedin_url: c.linkedin_url ?? '',
    company_name: company?.name ?? '', company_domain: company?.domain ?? '', company_linkedin_url: company?.linkedin_url ?? '',
  };
  const fail = async (msg: string) => {
    await db.from('email_lookups').update({ status: 'error', error: msg, completed_at: new Date().toISOString() }).eq('token', token);
    await db.from('contacts').update({ [col.status]: null, [col.at]: now }).eq('id', contactId);
    return { error: msg };
  };

  if (sec.mode === 'api') {
    try {
      const key = kind === 'email' ? 'routine' : kind === 'phone' ? 'phoneRoutine' : 'linkedinRoutine';
      let routine = intg.config?.[key] as ClayRoutine | undefined;
      if (!routine?.id) {
        // Leta upp funktionen i kundens eget Clay-workspace (standard-ID:n hör till ett annat workspace).
        routine = ((await connectClayApi(sec.apiKey).catch(() => ({}))) as any)[key] ?? (kind === 'phone' ? DEFAULT_PHONE_ROUTINE : undefined);
        if (!routine) throw new Error(kind === 'email'
          ? 'No “Work Email” function is set for Clay. Add its function ID under Settings → Integrations → Clay.'
          : 'No LinkedIn function is set for Clay. Add its function ID under Settings → Integrations → Clay.');
      }
      if (kind === 'linkedin' && !routine.inputs.length && !c.email && norm(routine.name) === 'enrichperson') {
        throw new Error('This Clay function needs an email to find the LinkedIn profile.');
      }
      const start = (r: ClayRoutine) => clayApi(sec.apiKey, `/routines/${routinePath(r.id)}/run`, {
        method: 'POST', body: { items: [{ id: token, inputs: routineInputs(r.inputs ?? [], person, kind) }] },
      });
      let run;
      try {
        run = await start(routine);
      } catch (err: any) {
        if (!/not.?found|404|does not exist|no such/i.test(String(err?.message ?? err))) throw err;
        // Clay hittar inte funktionen med sparat ID – leta upp den igen i workspacet och försök en gång till.
        const fresh = ((await connectClayApi(sec.apiKey).catch(() => ({}))) as any)[key] as ClayRoutine | undefined;
        if (!fresh?.id || routinePath(fresh.id) === routinePath(routine.id)) {
          throw new Error(`Clay will not run the function “${routine.name}” (${routinePath(routine.id)}) with this API key. Check that the key under Settings → Integrations → Clay was created in the same Clay workspace as the function. For your own (custom) functions, also turn on API access under the function’s Details in Clay.`);
        }
        routine = fresh;
        run = await start(routine);
        await db.from('tenant_integrations').update({ config: { ...intg.config, [key]: fresh } }).eq('tenant_id', tenantId).eq('provider', 'clay');
      }
      const runId = run.data?.routine_run_id as string | undefined;
      if (!runId) throw new Error('Clay did not start the run.');
      await db.from('email_lookups').update({ run_id: runId }).eq('token', token);
      await db.from('contacts').update({ [col.status]: 'pending', [col.at]: now }).eq('id', contactId);
      // Vänta en kort stund – ofta är Clay klart direkt.
      for (const wait of [2500, 3500, 5000]) {
        await new Promise((r) => setTimeout(r, wait));
        const res = await clayRunResult(sec.apiKey, runId, kind).catch(() => null);
        if (res) return { ok: true, ...(await finishLookup(tenantId, contactId, token, kind, res)) };
      }
      return { ok: true, status: 'pending', value: null };
    } catch (e: any) {
      return fail(String(e?.message ?? e).slice(0, 400));
    }
  }

  const { url, token: auth } = sec;
  const body = { playdesc_request_id: token, lookup: kind === 'email' ? 'email' : kind === 'phone' ? 'phone' : 'linkedin_url', callback_url: `${origin}/api/clay/email/${token}`, ...person };
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(auth ? { 'x-clay-webhook-auth': auth } : {}) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`Clay answered ${res.status}${res.status === 401 || res.status === 403 ? ' – check the auth token' : ''}`);
  } catch (e: any) {
    return fail(`Could not reach Clay: ${String(e?.message ?? e).slice(0, 200)}`);
  }
  await db.from('contacts').update({ [col.status]: 'pending', [col.at]: now }).eq('id', contactId);
  return { ok: true, status: 'pending', value: null };
}

const EMAIL_RE = /[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const EMAIL_KEYS = /^(email|work_?email|business_?email|professional_?email|found_?email|valid_?email|result|value)$/i;

/** Plockar ut e-postadressen ur det Clay skickar tillbaka (flera vanliga fältnamn, även nästlat). */
export function extractEmail(payload: unknown): string | null {
  const seen = new Set<unknown>();
  const byKey = (v: unknown, depth: number): string | null => {
    if (!v || typeof v !== 'object' || seen.has(v) || depth > 5) return null;
    seen.add(v);
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      if (EMAIL_KEYS.test(k.replace(/\s+/g, '_')) && typeof val === 'string') { const m = val.match(EMAIL_RE); if (m) return m[0]; }
    }
    for (const val of Object.values(v as Record<string, unknown>)) { const r = byKey(val, depth + 1); if (r) return r; }
    return null;
  };
  if (typeof payload === 'string') return payload.match(EMAIL_RE)?.[0] ?? null;
  const hit = byKey(payload, 0);
  if (hit) return hit;
  const anywhere = JSON.stringify(payload ?? '').match(EMAIL_RE);
  return anywhere?.[0] ?? null;
}

/* ---------- Personer på ett företag ("Find People at Company") ---------- */

/** Standard: Clays inbyggda "Find People at Company" (kan ersättas med eget funktions-ID i inställningarna). */
export const DEFAULT_PEOPLE_ROUTINE: ClayRoutine = { id: 'function:t_0tl2mkrRryrXi2CuFEv', name: 'Find People at Company', inputs: ['Company Domain', 'Company Social Profile URL'] };
const MAX_PEOPLE = 25;

export type FoundPerson = { full_name: string; title: string | null; linkedin_url: string | null; email: string | null };

const pick = (o: Record<string, unknown>, re: RegExp) => {
  for (const [k, v] of Object.entries(o)) if (re.test(norm(k)) && typeof v === 'string' && v.trim()) return v.trim();
  return null;
};

/** Plockar ut personer ur Clays svar – letar efter objekt med namn och/eller LinkedIn-profil, även nästlat. */
export function extractPeople(payload: unknown): FoundPerson[] {
  const out: FoundPerson[] = [];
  const seen = new Set<unknown>();
  const keys = new Set<string>();
  const walk = (v: unknown, depth: number) => {
    if (out.length >= MAX_PEOPLE * 2 || !v || typeof v !== 'object' || seen.has(v) || depth > 7) return;
    seen.add(v);
    if (Array.isArray(v)) { for (const x of v) walk(x, depth + 1); return; }
    const o = v as Record<string, unknown>;
    const first = pick(o, /^firstname$/);
    const last = pick(o, /^lastname$/);
    let name = pick(o, /^(fullname|name|personname|contactname)$/) ?? ([first, last].filter(Boolean).join(' ') || null);
    const liRaw = Object.values(o).find((x) => typeof x === 'string' && LI_RE.test(x)) as string | undefined;
    const linkedin = liRaw ? extractLinkedin(liRaw) : null;
    if (name && /^(https?:|www\.)/i.test(name)) name = null;
    if (name && (linkedin || pick(o, /title|headline|position|role/))) {
      const emailRaw = pick(o, /email/);
      const email = emailRaw?.match(EMAIL_RE)?.[0]?.toLowerCase() ?? null;
      const key = linkedin ?? `${name.toLowerCase()}`;
      if (!keys.has(key)) {
        keys.add(key);
        out.push({ full_name: name.slice(0, 200), title: pick(o, /^(title|jobtitle|headline|position|role|latestexperiencetitle|currenttitle)$/)?.slice(0, 200) ?? null, linkedin_url: linkedin, email });
      }
      return;
    }
    for (const x of Object.values(o)) {
      if (typeof x === 'string' && /^\s*[[{]/.test(x)) { try { walk(JSON.parse(x), depth + 1); } catch { /* inte JSON */ } }
      else walk(x, depth + 1);
    }
  };
  walk(payload, 0);
  return out.slice(0, MAX_PEOPLE);
}

const liKey = (u: string | null | undefined) => (u ? (u.match(LI_RE)?.[1] ?? '').toLowerCase().replace(/\/$/, '') : '');
const nameKey = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z]/g, '');

/** Lägger in hittade personer på företaget (hoppar över dem som redan finns) och sparar status. */
async function finishPeople(tenantId: string, companyId: string, lookupId: string, res: { people: FoundPerson[]; response: unknown; error?: string }) {
  const db = createAdminClient();
  const now = new Date().toISOString();
  let added = 0;
  if (res.people.length) {
    const { data: existing } = await db.from('contacts').select('full_name, email, linkedin_url').eq('tenant_id', tenantId).eq('company_id', companyId);
    const li = new Set((existing ?? []).map((c) => liKey(c.linkedin_url)).filter(Boolean));
    const em = new Set((existing ?? []).map((c) => (c.email ?? '').toLowerCase()).filter(Boolean));
    const nm = new Set((existing ?? []).map((c) => nameKey(c.full_name ?? '')).filter(Boolean));
    const rows = res.people.filter((p) => {
      const k = liKey(p.linkedin_url);
      if ((k && li.has(k)) || (p.email && em.has(p.email)) || nm.has(nameKey(p.full_name))) return false;
      if (k) li.add(k); if (p.email) em.add(p.email); nm.add(nameKey(p.full_name));
      return true;
    }).map((p) => ({ tenant_id: tenantId, company_id: companyId, full_name: p.full_name, title: p.title, linkedin_url: p.linkedin_url, email: p.email }));
    if (rows.length) {
      const { error } = await db.from('contacts').insert(rows);
      if (error) res = { ...res, error: error.message };
      else added = rows.length;
    }
  }
  const status = res.people.length ? 'found' : res.error ? 'error' : 'not_found';
  await db.from('people_lookups').update({ status, found: res.people.length, added, completed_at: now, response: res.response as any, error: res.error ?? null }).eq('id', lookupId);
  await db.from('companies').update({ people_lookup_status: status === 'error' ? 'not_found' : status, people_lookup_at: now }).eq('id', companyId).eq('tenant_id', tenantId);
  return { status, found: res.people.length, added, error: res.error };
}

async function clayPeopleResult(apiKey: string, runId: string) {
  const r = await clayApi(apiKey, `/routines/run/${encodeURIComponent(runId)}/results?limit=10`);
  if (r.status === 202 || r.data?.status !== 'complete') return null;
  const item = (r.data?.data ?? [])[0];
  if (!item) return { people: [], response: r.data };
  if (item.status === 'failed') return { people: [], response: item, error: item.error?.message ?? 'Clay could not run the function' };
  return { people: extractPeople(item.result ?? {}), response: item.result ?? {} };
}

/** Ber Clay hitta personer på företaget. Väntar en kort stund på svaret, annars hämtas det med checkClayPeople. */
export async function requestPeopleFromClay(tenantId: string, companyId: string, requestedBy: string) {
  const intg = await getIntegrationWithSecret(tenantId, { provider: 'clay' });
  if (!intg) return { error: 'Clay is not connected. An admin can connect it under Settings → Integrations.' };
  const sec = claySecret(intg.secret);
  if (sec.mode !== 'api') return { error: 'Finding people needs Clay connected with an API key (Settings → Integrations → Clay).' };
  const db = createAdminClient();
  const { data: c } = await db.from('companies').select('id, name, domain, linkedin_url').eq('id', companyId).eq('tenant_id', tenantId).maybeSingle();
  if (!c) return { error: 'Company not found.' };
  if (!c.domain && !c.linkedin_url) return { error: 'Clay needs the company’s domain or LinkedIn page to find people.' };

  const routine: ClayRoutine = (intg.config?.peopleRoutine as ClayRoutine | undefined)?.id ? intg.config.peopleRoutine as ClayRoutine
    : (await connectClayApi(sec.apiKey).catch(() => null))?.peopleRoutine ?? DEFAULT_PEOPLE_ROUTINE;
  const inputs: Record<string, string> = {};
  for (const name of routine.inputs.length ? routine.inputs : DEFAULT_PEOPLE_ROUTINE.inputs) {
    const k = norm(name);
    const v = /linkedin|social|profile|url/.test(k) && !/domain|website/.test(k) ? c.linkedin_url
      : /domain|website|identifier/.test(k) ? c.domain : /name/.test(k) ? c.name : null;
    if (v) inputs[name] = v;
  }
  const { data: l, error } = await db.from('people_lookups').insert({ tenant_id: tenantId, company_id: companyId, requested_by: requestedBy }).select('id').single();
  if (error || !l) return { error: error?.message ?? 'Could not save the request.' };
  const now = new Date().toISOString();
  try {
    const run = await clayApi(sec.apiKey, `/routines/${routinePath(routine.id)}/run`, { method: 'POST', body: { items: [{ id: l.id, inputs }] } });
    const runId = run.data?.routine_run_id as string | undefined;
    if (!runId) throw new Error('Clay did not start the run.');
    await db.from('people_lookups').update({ run_id: runId }).eq('id', l.id);
    await db.from('companies').update({ people_lookup_status: 'pending', people_lookup_at: now }).eq('id', companyId);
    for (const wait of [3000, 4000, 6000]) {
      await new Promise((r) => setTimeout(r, wait));
      const res = await clayPeopleResult(sec.apiKey, runId).catch(() => null);
      if (res) return { ok: true, ...(await finishPeople(tenantId, companyId, l.id, res)) };
    }
    return { ok: true, status: 'pending', found: 0, added: 0 };
  } catch (e: any) {
    const msg = String(e?.message ?? e).slice(0, 200);
    await db.from('people_lookups').update({ status: 'error', error: msg, completed_at: new Date().toISOString() }).eq('id', l.id);
    await db.from('companies').update({ people_lookup_status: null, people_lookup_at: now }).eq('id', companyId);
    return { error: msg };
  }
}

/** Kollar en pågående personsökning för ett företag. */
export async function checkClayPeople(tenantId: string, companyId: string) {
  const db = createAdminClient();
  const { data: l } = await db.from('people_lookups').select('id, run_id, status, requested_at, found, added')
    .eq('tenant_id', tenantId).eq('company_id', companyId).order('requested_at', { ascending: false }).limit(1).maybeSingle();
  if (!l || l.status !== 'pending' || !l.run_id) return { status: l?.status ?? 'none', found: l?.found ?? 0, added: l?.added ?? 0 };
  const intg = await getIntegrationWithSecret(tenantId, { provider: 'clay' });
  const sec = intg ? claySecret(intg.secret) : null;
  if (!sec || sec.mode !== 'api') return { status: 'pending', found: 0, added: 0 };
  try {
    const res = await clayPeopleResult(sec.apiKey, l.run_id);
    if (!res) {
      if (Date.now() - new Date(l.requested_at).getTime() > 30 * 60 * 1000) return finishPeople(tenantId, companyId, l.id, { people: [], response: null, error: 'Clay did not finish within 30 minutes' });
      return { status: 'pending', found: 0, added: 0 };
    }
    return finishPeople(tenantId, companyId, l.id, res);
  } catch {
    return { status: 'pending', found: 0, added: 0 };
  }
}

const TITLE_KEYS = /^(jobtitle|currenttitle|latestexperiencetitle|currentjobtitle|title|position)$/;
const cleanTitle = (v: unknown) => (typeof v === 'string' && v.trim() && v.trim().length <= 120 && !/^https?:/i.test(v.trim()) ? v.trim() : null);
const coKey = (s: string) => s.toLowerCase().replace(/\b(ab|aktiebolag|inc|ltd|llc|gmbh|as|oy|group|holding)\b/g, '').replace(/[^a-z0-9]/g, '');

/** Plockar ut personens nuvarande titel ur Clays svar – helst från den pågående anställningen på rätt bolag. */
export function extractTitle(payload: unknown, companyName = ''): string | null {
  let root = payload;
  if (typeof root === 'string') { try { root = JSON.parse(root); } catch { return null; } }
  if (!root || typeof root !== 'object') return null;
  const want = coKey(companyName);
  // 1) Anställningar (experience-listor): pågående, helst på aktuellt bolag.
  const jobs: { title: string; current: boolean; match: boolean }[] = [];
  const seen = new Set<unknown>();
  const walk = (v: unknown, depth: number) => {
    if (!v || typeof v !== 'object' || seen.has(v) || depth > 6) return;
    seen.add(v);
    if (Array.isArray(v)) { for (const x of v) walk(x, depth + 1); return; }
    const o = v as Record<string, unknown>;
    const t = cleanTitle(Object.entries(o).find(([k]) => /^(title|jobtitle|position|role)$/.test(norm(k)))?.[1]);
    const coRaw = Object.entries(o).find(([k]) => /^(company|companyname|organization|organizationname|employer)$/.test(norm(k)))?.[1];
    const coName = typeof coRaw === 'string' ? coRaw : coRaw && typeof coRaw === 'object' ? String((coRaw as any).name ?? '') : '';
    if (t && coName) {
      const end = Object.entries(o).find(([k]) => /^(enddate|end|endedon|to)$/.test(norm(k)))?.[1];
      const cur = Object.entries(o).find(([k]) => /^(iscurrent|current)$/.test(norm(k)))?.[1];
      const ck = coKey(coName);
      jobs.push({ title: t, current: cur === true || end == null || end === '' || /present/i.test(String(end)), match: Boolean(want && ck && (ck.includes(want) || want.includes(ck))) });
    }
    for (const x of Object.values(o)) walk(x, depth + 1);
  };
  walk(root, 0);
  const job = jobs.find((j) => j.match && j.current) ?? jobs.find((j) => j.match) ?? (want ? null : jobs.find((j) => j.current));
  if (job) return job.title;
  // 2) Titelfält direkt på personen (grundast först).
  let level: unknown[] = [root];
  for (let d = 0; d < 4 && level.length; d++) {
    const next: unknown[] = [];
    for (const v of level) {
      if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
        if (TITLE_KEYS.test(norm(k))) { const t = cleanTitle(val); if (t) return t; }
        if (val && typeof val === 'object' && !Array.isArray(val)) next.push(val);
      }
    }
    level = next;
  }
  return null;
}
