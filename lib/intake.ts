import 'server-only';
import { createAdminClient } from './supabase/admin';

// ---------- Inställningar för signalintag (per kund) ----------

export type IntakeChannel = 'webhook' | 'api' | 'mcp';
export type MatchRules = { company_name: boolean; contact_email: boolean; contact_linkedin: boolean; contact_name: boolean };
export type ReviewMode = 'new_records' | 'all' | 'off';
export type IntakeSettings = { channels: Record<IntakeChannel, boolean>; match: MatchRules; review: ReviewMode };

export const DEFAULT_INTAKE: IntakeSettings = {
  channels: { webhook: true, api: true, mcp: true },
  match: { company_name: true, contact_email: true, contact_linkedin: true, contact_name: true },
  review: 'new_records',
};

export function parseIntake(raw: any): IntakeSettings {
  const r = raw && typeof raw === 'object' ? raw : {};
  const b = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
  return {
    channels: {
      webhook: b(r.channels?.webhook, true), api: b(r.channels?.api, true), mcp: b(r.channels?.mcp, true),
    },
    match: {
      company_name: b(r.match?.company_name, true), contact_email: b(r.match?.contact_email, true),
      contact_linkedin: b(r.match?.contact_linkedin, true), contact_name: b(r.match?.contact_name, true),
    },
    review: ['new_records', 'all', 'off'].includes(r.review) ? r.review : 'new_records',
  };
}

const cache = new Map<string, { at: number; v: IntakeSettings }>();
export async function getIntake(tenantId: string): Promise<IntakeSettings> {
  const hit = cache.get(tenantId);
  if (hit && Date.now() - hit.at < 10_000) return hit.v;
  const { data } = await createAdminClient().from('tenants').select('intake').eq('id', tenantId).maybeSingle();
  const v = parseIntake(data?.intake);
  cache.set(tenantId, { at: Date.now(), v });
  return v;
}

export async function saveIntake(tenantId: string, s: IntakeSettings) {
  const { error } = await createAdminClient().from('tenants').update({ intake: s }).eq('id', tenantId);
  if (error) throw new Error(error.message);
  cache.delete(tenantId);
}

export const CHANNEL_OFF = 'This channel is turned off in Settings → Signal intake.';

// ---------- Fältmappning (webhookar) ----------

export const MAP_KEYS = [
  ['company_name', 'Company name'], ['company_domain', 'Company domain / website'],
  ['contact_name', 'Person name'], ['contact_email', 'Person email'], ['contact_linkedin', 'Person LinkedIn URL'], ['contact_title', 'Person job title'],
  ['signal_date', 'Signal date'], ['signal_title', 'Signal title'], ['signal_summary', 'Signal information (text)'],
  ['signal_url', 'Signal link'], ['signal_type', 'Signal type'],
] as const;
export type MapKey = (typeof MAP_KEYS)[number][0];
export type About = 'auto' | 'company' | 'contact';
export type FieldMap = { about: About; fields: Partial<Record<MapKey, string>>; details: string[]; details_all: boolean };

export function parseMapping(raw: any): FieldMap | null {
  if (!raw || typeof raw !== 'object') return null;
  const fields: Partial<Record<MapKey, string>> = {};
  for (const [k] of MAP_KEYS) if (typeof raw.fields?.[k] === 'string' && raw.fields[k].trim()) fields[k] = raw.fields[k].trim().slice(0, 200);
  return {
    about: ['company', 'contact'].includes(raw.about) ? raw.about : 'auto',
    fields,
    details: Array.isArray(raw.details) ? raw.details.filter((x: unknown) => typeof x === 'string' && x.trim()).map((x: string) => x.trim().slice(0, 200)).slice(0, 40) : [],
    details_all: raw.details_all === true,
  };
}

/** Hämtar ett värde med punktnotation, t.ex. "person.contact.email" eller "jobs.0.title". */
export function getPath(obj: any, path: string): unknown {
  let cur = obj;
  for (const part of path.split('.')) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = Array.isArray(cur) && /^\d+$/.test(part) ? cur[Number(part)] : cur[part];
  }
  return cur;
}

/** Alla fält i ett exempelanrop som punktvägar, med exempelvärde – används för att välja fält i mappningen. */
export function listPaths(obj: any, prefix = '', depth = 0, out: { path: string; sample: string }[] = []) {
  if (!obj || typeof obj !== 'object' || depth > 4 || out.length > 150) return out;
  if (Array.isArray(obj) && prefix && obj.every((x) => x == null || typeof x !== 'object')) {
    out.push({ path: prefix, sample: obj.slice(0, 5).join(', ').slice(0, 80) });
    return out;
  }
  const entries = Array.isArray(obj) ? obj.slice(0, 1).map((v, i) => [String(i), v] as const) : Object.entries(obj);
  for (const [k, v] of entries) {
    const p = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object') listPaths(v, p, depth + 1, out);
    else out.push({ path: p, sample: v == null ? '' : String(v).slice(0, 80) });
  }
  return out;
}

const prim = (v: unknown) => (v == null || v === '' ? undefined : typeof v === 'object' ? undefined : String(v));

/** Läser ett anrop enligt webhookens mappning: platta standardfält + vad signalen gäller + extra information. */
export function applyMapping(item: Record<string, any>, map: FieldMap | null): { flat: Record<string, any>; details: Record<string, unknown> | null; about: About } {
  const flat: Record<string, any> = { ...item };
  if (!map) return { flat, details: readDetails(item), about: readAbout(item) };
  const used = new Set<string>();
  for (const [k] of MAP_KEYS) {
    const path = map.fields[k];
    if (!path) continue;
    used.add(path);
    const v = getPath(item, path);
    if (k === 'signal_summary' && v && typeof v === 'object') { flat.details = { ...(flat.details ?? {}), [path]: v }; continue; }
    const s = prim(v);
    if (s !== undefined) flat[k] = s;
  }
  let details: Record<string, unknown> | null = readDetails(item);
  if (map.details_all) {
    const all: Record<string, unknown> = {};
    for (const { path } of listPaths(item)) if (!used.has(path)) all[path] = getPath(item, path);
    details = { ...(details ?? {}), ...all };
  } else if (map.details.length) {
    const sel: Record<string, unknown> = {};
    for (const p of map.details) { const v = getPath(item, p); if (v !== undefined && v !== null && v !== '') sel[p] = v; }
    details = { ...(details ?? {}), ...sel };
  }
  if (flat.details && typeof flat.details === 'object') details = { ...(details ?? {}), ...flat.details };
  const about = map.about !== 'auto' ? map.about : readAbout(item);
  return { flat, details: details && Object.keys(details).length ? details : null, about };
}

export function readAbout(item: any): About {
  const v = String(item?.signal_about ?? item?.about ?? item?.subject ?? item?.signal?.about ?? item?.event?.about ?? '').toLowerCase();
  if (['company', 'företag', 'bolag', 'account', 'organization'].includes(v)) return 'company';
  if (['contact', 'person', 'kontakt', 'kontaktperson', 'people', 'lead'].includes(v)) return 'contact';
  return 'auto';
}

export function readDetails(item: any): Record<string, unknown> | null {
  const d = item?.details ?? item?.signal?.details ?? item?.event?.details ?? item?.signal_details;
  if (d && typeof d === 'object' && !Array.isArray(d)) return d;
  if (Array.isArray(d)) return { items: d };
  if (typeof d === 'string' && d.trim()) {
    try { const j = JSON.parse(d); if (j && typeof j === 'object') return Array.isArray(j) ? { items: j } : j; } catch { /* vanlig text */ }
    return { info: d };
  }
  return null;
}

/** Storleksbegränsning så att en enskild signal inte blir enorm. */
export function trimDetails(d: Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  if (!d) return null;
  try {
    const s = JSON.stringify(d);
    return s.length <= 30_000 ? d : { note: 'Information was too large and has been shortened', preview: s.slice(0, 30_000) };
  } catch { return null; }
}
