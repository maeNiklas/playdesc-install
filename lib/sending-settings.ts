import 'server-only';
import { createAdminClient } from './supabase/admin';
import { DEFAULT_HOURS, type SendHours } from './work-hours';

export type SendingSettings = {
  paused: boolean;
  email: SendHours & { dailyLimit: number; minGap: number };
};
export const DEFAULT_SENDING: SendingSettings = { paused: false, email: { ...DEFAULT_HOURS, dailyLimit: 50, minGap: 0 } };
export const MAX_EMAIL_DAILY = 500;

export async function getSendingSettings(tenantId: string): Promise<SendingSettings> {
  const { data } = await createAdminClient().from('sending_settings')
    .select('paused, email_days, email_start, email_end, email_daily_limit, email_min_gap').eq('tenant_id', tenantId).maybeSingle();
  if (!data) return DEFAULT_SENDING;
  return {
    paused: !!data.paused,
    email: {
      days: (data.email_days as number[] | null)?.length ? (data.email_days as number[]) : DEFAULT_HOURS.days,
      start: data.email_start ?? DEFAULT_HOURS.start, end: data.email_end ?? DEFAULT_HOURS.end,
      dailyLimit: data.email_daily_limit ?? 50, minGap: data.email_min_gap ?? 0,
    },
  };
}

/** Om en avsändare får skicka ett mejl till just nu enligt dygnstak och minsta paus. null = ok, annars orsak. */
export async function emailQuotaBlock(tenantId: string, userEmail: string, s: SendingSettings, now = new Date()): Promise<string | null> {
  const db = createAdminClient();
  const dayStart = new Date(now);
  const sthlm = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  // Midnatt svensk tid (±1 h räcker för ett dygnstak).
  dayStart.setTime(Date.parse(`${sthlm}T00:00:00+01:00`));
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
