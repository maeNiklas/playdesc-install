import 'server-only';
import { createAdminClient } from './supabase/admin';
import { offDates, type DayOff } from './holidays';
import { DEFAULT_HOURS, dayOffName, swedishDate, type SendHours } from './work-hours';

export type SendingSettings = {
  paused: boolean;
  email: SendHours & { dailyLimit: number; minGap: number };
  /** Outreach-kön: sekvens (mejl först, LinkedIn X dagar senare) eller separata kanaler, och hur de hänvisar till varandra. */
  queue: { mode: 'sequence' | 'separate'; linkedinAfterDays: number; channelRules: string };
  /** Stoppdagar: valda helgdagar (nycklar i lib/holidays) och egna dagar/perioder. Datumen finns uträknade i email.off. */
  daysOff: { holidays: string[]; custom: DayOff[] };
};
export const DEFAULT_CHANNEL_RULES = 'If the email has been sent before the LinkedIn text goes out, the LinkedIn text may briefly refer to it (e.g. "Did you see my email?") without repeating it. The email never mentions LinkedIn.';
export const DEFAULT_SENDING: SendingSettings = { paused: false, email: { ...DEFAULT_HOURS, dailyLimit: 50, minGap: 0 }, queue: { mode: 'sequence', linkedinAfterDays: 2, channelRules: DEFAULT_CHANNEL_RULES }, daysOff: { holidays: [], custom: [] } };
export const MAX_EMAIL_DAILY = 500;

export async function getSendingSettings(tenantId: string): Promise<SendingSettings> {
  const db = createAdminClient();
  const today = swedishDate();
  const [{ data, error }, days] = await Promise.all([db.from('sending_settings')
    .select('paused, email_days, email_start, email_end, email_daily_limit, email_min_gap, queue_mode, linkedin_after_days, channel_rules, holidays_off').eq('tenant_id', tenantId).maybeSingle(),
    // Nyss passerade dagar behövs för att veta om något som väntar har flyttats fram.
    db.from('sending_days_off').select('id, from_date, to_date, label').eq('tenant_id', tenantId)
      .gte('to_date', new Date(Date.parse(today) - 60 * 86_400_000).toISOString().slice(0, 10)).order('from_date').limit(500)]);
  // Går reglerna inte att läsa får inget skickas: hellre ett fel än ett utskick på en stoppdag eller under paus.
  if (error || days.error) throw new Error(`Could not read the sending rules: ${(error ?? days.error)!.message}`);
  const custom: DayOff[] = (days.data ?? []).map((d) => ({ id: d.id, from: d.from_date, to: d.to_date, label: d.label }));
  const holidays = (data?.holidays_off as string[] | null) ?? [];
  const daysOff = { holidays, custom };
  const off = offDates(holidays, custom, +today.slice(0, 4));
  if (!data) return { ...DEFAULT_SENDING, email: { ...DEFAULT_SENDING.email, off }, daysOff };
  return {
    paused: !!data.paused,
    email: {
      days: (data.email_days as number[] | null)?.length ? (data.email_days as number[]) : DEFAULT_HOURS.days,
      start: data.email_start ?? DEFAULT_HOURS.start, end: data.email_end ?? DEFAULT_HOURS.end,
      dailyLimit: data.email_daily_limit ?? 50, minGap: data.email_min_gap ?? 0, off,
    },
    daysOff,
    queue: {
      mode: data.queue_mode === 'separate' ? 'separate' : 'sequence',
      linkedinAfterDays: data.linkedin_after_days ?? 2,
      channelRules: (data.channel_rules as string | null)?.trim() || DEFAULT_CHANNEL_RULES,
    },
  };
}

/** Varför inget får skickas alls just nu (paus eller stoppdag), annars null. */
export function sendingStop(s: SendingSettings, now = new Date()): string | null {
  if (s.paused) return 'All sending is paused';
  const name = dayOffName(s.email.off, now);
  return name ? `Today is a day off (${name})` : null;
}

/** Midnatt svensk tid (±1 h räcker för ett dygnstak). */
export const swedishDayStart = (now = new Date()) => new Date(`${swedishDate(now)}T00:00:00+01:00`);

/** Om en avsändare får skicka ett mejl till just nu enligt dygnstak och minsta paus. null = ok, annars orsak. */
export async function emailQuotaBlock(tenantId: string, userEmail: string, s: SendingSettings, now = new Date()): Promise<string | null> {
  const db = createAdminClient();
  const dayStart = swedishDayStart(now);
  const [{ count }, { data: last }] = await Promise.all([
    db.from('email_sends').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId).eq('user_email', userEmail).gte('sent_at', dayStart.toISOString()),
    s.email.minGap > 0
      ? db.from('email_sends').select('sent_at').eq('tenant_id', tenantId).eq('user_email', userEmail).order('sent_at', { ascending: false }).limit(1).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  if ((count ?? 0) >= s.email.dailyLimit) return `the daily limit of ${s.email.dailyLimit} emails per sender is reached`;
  if (last?.sent_at && now.getTime() - Date.parse(last.sent_at) < s.email.minGap * 60_000) return `at least ${s.email.minGap} min between emails`;
  return null;
}

/** Har ett mejl faktiskt gått ut till personen (inte bara schemalagts)? Avgör om LinkedIn-texten får hänvisa till mejlet. */
export async function emailSentTo(tenantId: string, contactId: string | null | undefined, before = new Date()) {
  if (!contactId) return false;
  const { count } = await createAdminClient().from('email_sends').select('id', { count: 'exact', head: true })
    .eq('tenant_id', tenantId).eq('contact_id', contactId).lte('sent_at', before.toISOString());
  return (count ?? 0) > 0;
}
