import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';

export type LogChannel = 'clay' | 'webhook' | 'api' | 'mcp';
export type LogStatus = 'created' | 'updated' | 'duplicate' | 'rejected' | 'error';
export type LogEntry = {
  channel: LogChannel; channel_ref?: string | null; status: LogStatus;
  event_id?: string | null; company_id?: string | null; company_name?: string | null; title?: string | null;
  error?: string | null; payload?: unknown;
};

const MAX_PAYLOAD = 20_000;
const s = (v: unknown, max = 300) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

function trimPayload(p: unknown) {
  if (p === undefined) return null;
  try {
    const json = JSON.stringify(p);
    if (json.length <= MAX_PAYLOAD) return JSON.parse(json);
    return { truncated: true, size: json.length, preview: json.slice(0, MAX_PAYLOAD) };
  } catch { return { unserializable: String(p).slice(0, 500) }; }
}

/** Plockar bolagsnamn och rubrik ur ett okänt anrop (även när det avvisades). */
export function guessNames(raw: any): { company_name: string | null; title: string | null } {
  if (!raw || typeof raw !== 'object') return { company_name: null, title: null };
  const c = raw.company;
  return {
    company_name: s(typeof c === 'string' ? c : c?.name) ?? s(raw.company_name) ?? s(raw.companyName) ?? s(raw.organization) ?? s(c?.domain) ?? s(raw.domain) ?? s(raw.company_domain),
    title: s(raw.event?.title) ?? s(raw.signal?.title) ?? s(raw.title) ?? s(raw.signal_title) ?? s(raw.headline) ?? s(raw.summary, 200),
  };
}

/** Loggar inkommande signaler för en kund. Kastar aldrig – loggen får inte stoppa intaget. */
export async function logSignals(tenantId: string, entries: LogEntry[]) {
  if (!entries.length) return;
  try {
    const rows = entries.map((e) => ({
      tenant_id: tenantId, channel: e.channel, channel_ref: e.channel_ref ?? null, status: e.status,
      event_id: e.event_id ?? null, company_id: e.company_id ?? null,
      company_name: e.company_name?.slice(0, 300) ?? null, title: e.title?.slice(0, 500) ?? null,
      error: e.error?.slice(0, 1000) ?? null, payload: trimPayload(e.payload),
    }));
    for (let i = 0; i < rows.length; i += 100) {
      const { error } = await createAdminClient().from('signal_log').insert(rows.slice(i, i + 100));
      if (error) console.error('[signal-log]', error.message);
    }
  } catch (e) { console.error('[signal-log]', e); }
}

/** Rensar loggen äldre än 90 dagar (körs från det schemalagda jobbet). */
export async function pruneSignalLog() {
  await createAdminClient().from('signal_log').delete().lt('received_at', new Date(Date.now() - 90 * 86400e3).toISOString());
}
