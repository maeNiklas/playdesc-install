import 'server-only';
import { blockedReason } from './blocklist';
import { getLinkup } from './linkup';
import { createAdminClient } from './supabase/admin';
import { track, trackError, trackWarning } from './tenant-jobs';
import { dayOffName, WORK_TZ } from './work-hours';
import { emailSentTo, getSendingSettings } from './sending-settings';

export type LinkedInSettings = {
  daily_limit: number; window_start: number; window_end: number; min_gap: number; max_gap: number;
  weekdays_only: boolean; paused: boolean; next_send_at: string | null;
  /** Tillåtna dagar (0 = sön … 6 = lör). null = använd weekdays_only. */
  days: number[] | null;
  /** Om meddelanden efter accepterad förfrågan också ska följa tidsfönstret. */
  followups_in_window: boolean;
  /** Stoppdagar (datum → namn), gemensamma med mejlen. */
  off?: Record<string, string>;
};
export const DEFAULT_LI_SETTINGS: LinkedInSettings = {
  daily_limit: 30, window_start: 480, window_end: 990, min_gap: 8, max_gap: 22, weekdays_only: true, paused: false, next_send_at: null, days: null, followups_in_window: false,
};
export const MAX_DAILY_LIMIT = 80;

export async function getLinkedInSettings(tenantId: string): Promise<LinkedInSettings> {
  const [{ data, error }, sending] = await Promise.all([createAdminClient().from('linkedin_settings').select('daily_limit, window_start, window_end, min_gap, max_gap, weekdays_only, paused, next_send_at, days, followups_in_window').eq('tenant_id', tenantId).maybeSingle(), getSendingSettings(tenantId)]);
  if (error) throw new Error(`Could not read the LinkedIn sending rules: ${error.message}`);
  return { ...DEFAULT_LI_SETTINGS, ...(data ?? {}), off: sending.email.off };
}

export const hhmm = (mins: number) => `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;

/** Svensk lokaltid: minuter efter midnatt, veckodag (0 = sön) och datum. */
function local(d: Date) {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: WORK_TZ, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', weekday: 'short', hourCycle: 'h23' }).formatToParts(d);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? '0';
  return { y: +g('year'), mo: +g('month'), d: +g('day'), mins: (+g('hour') % 24) * 60 + +g('minute'), wd: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(g('weekday')) };
}
/** UTC-tidpunkt för svensk kalendertid y-mo-d + minuter (hanterar sommartid). */
function zoned(y: number, mo: number, d: number, mins: number) {
  let t = Date.UTC(y, mo - 1, d, 0, mins);
  for (let i = 0; i < 2; i++) {
    const l = local(new Date(t));
    t -= Date.UTC(l.y, l.mo - 1, l.d, 0, l.mins) - Date.UTC(y, mo - 1, d, 0, mins);
  }
  return new Date(t);
}
const okDay = (s: LinkedInSettings, wd: number) => (s.days?.length ? s.days.includes(wd) : !s.weekdays_only || (wd >= 1 && wd <= 5));

export function inWindow(s: LinkedInSettings, now = new Date()) {
  const l = local(now);
  return okDay(s, l.wd) && !dayOffName(s.off, now) && l.mins >= s.window_start && l.mins < s.window_end;
}
/** Början på dagens (svenska) dygn i UTC – för dygnstaket. */
export function startOfToday(now = new Date()) {
  const l = local(now);
  return zoned(l.y, l.mo, l.d, 0);
}
/** Nästa gång fönstret öppnar (eller nu om det är öppet). */
export function nextWindowOpen(s: LinkedInSettings, now = new Date()) {
  if (inWindow(s, now)) return now;
  const l = local(now);
  for (let k = 0; k < 800; k++) {
    const probe = zoned(l.y, l.mo, l.d + k, 720);
    const pl = local(probe);
    const open = zoned(pl.y, pl.mo, pl.d, s.window_start);
    if (okDay(s, pl.wd) && !dayOffName(s.off, probe) && open > now) return open;
  }
  return now;
}
const randomGap = (s: LinkedInSettings) => {
  const lo = Math.max(1, Math.min(s.min_gap, s.max_gap)), hi = Math.max(lo, s.max_gap);
  return (lo + Math.random() * (hi - lo)) * 60_000;
};

/** Antal LinkedIn-åtgärder (kontaktförfrågningar och meddelanden) som skickats i dag, svensk tid. */
export async function sentToday(tenantId: string, now = new Date()) {
  const since = startOfToday(now).toISOString();
  const { count } = await createAdminClient().from('linkedin_outreach').select('id', { count: 'exact', head: true })
    .eq('tenant_id', tenantId).or(`invited_at.gte.${since},message_sent_at.gte.${since}`);
  return count ?? 0;
}

/** Fyller i mallens variabler för en person. */
export function renderTemplate(text: string, p: { full_name: string; title: string | null; company: string | null }) {
  const [first, ...rest] = p.full_name.trim().split(/\s+/);
  const vars: Record<string, string> = { first_name: first ?? '', last_name: rest.join(' '), full_name: p.full_name, title: p.title ?? '', company: p.company ?? '' };
  return text.replace(/\{\{?\s*(first_name|last_name|full_name|title|company)\s*\}?\}/g, (_, k) => vars[k] ?? '').replace(/[ \t]+\n/g, '\n').trim();
}

/**
 * Körs av schemalagda jobb (var 5:e minut, och var 15:e via send-scheduled): skickar högst ETT köat
 * LinkedIn-utskick per kund och körning, när tidsfönstret är öppet, dygnstaket inte är nått och den
 * slumpade pausen sedan förra utskicket har gått. Är personen redan kontakt skickas meddelandet direkt;
 * annars skickas en kontaktförfrågan och meddelandet går ut när den accepterats.
 */
export async function processLinkedInQueue(deadline: number) {
  const db = createAdminClient();
  const res = { tenants: 0, sent: 0, invited: 0, failed: 0, waiting: 0 };
  const ready = `not_before.is.null,not_before.lte.${new Date().toISOString()}`;
  const { data: rows } = await db.from('linkedin_outreach').select('tenant_id').eq('status', 'queued').or(ready).limit(2000);
  const tenants = [...new Set((rows ?? []).map((r) => r.tenant_id as string))];
  for (const t of tenants) {
    if (Date.now() > deadline) break;
    res.tenants++;
    const s = await getLinkedInSettings(t);
    const now = new Date();
    if (s.paused || !inWindow(s, now) || (await getSendingSettings(t)).paused) { res.waiting++; continue; }
    const windowStart = zoned(local(now).y, local(now).mo, local(now).d, s.window_start);
    // Första utskicket för dagen: börja en slumpad stund efter att fönstret öppnat.
    if (!s.next_send_at || new Date(s.next_send_at) < windowStart) {
      const first = new Date(Math.max(now.getTime(), windowStart.getTime() + Math.random() * s.max_gap * 60_000));
      await db.from('linkedin_settings').upsert({ tenant_id: t, next_send_at: first.toISOString() }, { onConflict: 'tenant_id' });
      if (first > now) { res.waiting++; continue; }
    } else if (new Date(s.next_send_at) > now) { res.waiting++; continue; }
    if ((await sentToday(t, now)) >= s.daily_limit) { res.waiting++; continue; }

    // Lås: bara en körning får boka nästa tid (skyddar mot två jobb som körs samtidigt).
    const next = new Date(now.getTime() + randomGap(s)).toISOString();
    const { data: locked } = await db.from('linkedin_settings').update({ next_send_at: next }).eq('tenant_id', t).lte('next_send_at', now.toISOString()).select('tenant_id');
    if (!locked?.length) continue;

    const { data: o } = await db.from('linkedin_outreach').select('*').eq('tenant_id', t).eq('status', 'queued').or(ready).order('queued_at', { ascending: true }).limit(1).maybeSingle();
    if (!o) continue;
    const { data: mine } = await db.from('linkedin_outreach').update({ status: 'sending', attempts: (o.attempts ?? 0) + 1 }).eq('id', o.id).eq('status', 'queued').select('id').maybeSingle();
    if (!mine) continue;

    const blocked = o.contact_id ? await blockedReason(t, o.contact_id) : null;
    if (blocked) {
      await db.from('linkedin_outreach').update({ status: 'failed', error: `Not sent – the person is on the do-not-contact list: ${blocked}`.slice(0, 300) }).eq('id', o.id);
      res.failed++; continue;
    }
    const li = await getLinkup(t);
    try {
      if (!li) throw new Error('LinkupAPI is not connected.');
      const { connected } = await li.getProfile(o.profile_url);
      const at = new Date().toISOString();
      // Texter som hänvisar till mejlet används bara om mejlet faktiskt har gått ut – annars reservversionen.
      const noEmail = (o.message_no_email || o.invite_note_no_email) && !(await emailSentTo(t, o.contact_id));
      if (connected && !o.message) {
        await db.from('linkedin_outreach').update({ status: 'connected', connected_at: at, error: null }).eq('id', o.id);
      } else if (connected) {
        await li.sendMessage(o.profile_url, noEmail && o.message_no_email ? o.message_no_email : o.message);
        await db.from('linkedin_outreach').update({ status: 'message_sent', connected_at: at, message_sent_at: at, error: null }).eq('id', o.id);
        res.sent++; track(t, 'linkedin_sent');
      } else {
        await li.invite(o.profile_url, noEmail && o.invite_note_no_email ? o.invite_note_no_email : o.invite_note);
        await db.from('linkedin_outreach').update({ status: 'invite_pending', invited_at: at, last_checked_at: at, error: null }).eq('id', o.id);
        res.invited++; track(t, 'linkedin_invited');
      }
      await li.ok();
    } catch (e: any) {
      const msg = String(e?.message ?? e).slice(0, 300);
      const giveUp = (o.attempts ?? 0) + 1 >= 3;
      await db.from('linkedin_outreach').update({ status: giveUp ? 'failed' : 'queued', error: msg }).eq('id', o.id);
      if (li) await li.fail(e);
      if (giveUp) { res.failed++; trackError(t, `LinkedIn queue: gave up after 3 attempts: ${msg}`); }
      else trackWarning(t, `LinkedIn queue: will retry: ${msg}`);
    }
  }
  return res;
}
