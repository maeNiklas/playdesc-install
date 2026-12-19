import 'server-only';
import { createAdminClient } from './supabase/admin';
import { DEFAULT_HOURS, type SendHours } from './work-hours';

export type SendingSettings = {
  paused: boolean;
  email: SendHours & { dailyLimit: number; minGap: number };
  /** Outreach-kön: sekvens (mejl först, LinkedIn X dagar senare) eller separata kanaler, och hur de hänvisar till varandra. */
  queue: { mode: 'sequence' | 'separate'; linkedinAfterDays: number; channelRules: string };
};
export const DEFAULT_CHANNEL_RULES = 'If the email has been sent before the LinkedIn text goes out, the LinkedIn text may briefly refer to it (e.g. "Did you see my email?") without repeating it. The email never mentions LinkedIn.';
export const DEFAULT_SENDING: SendingSettings = { paused: false, email: { ...DEFAULT_HOURS, dailyLimit: 50, minGap: 0 }, queue: { mode: 'sequence', linkedinAfterDays: 2, channelRules: DEFAULT_CHANNEL_RULES } };
export const MAX_EMAIL_DAILY = 500;

export async function getSendingSettings(tenantId: string): Promise<SendingSettings> {
  const { data } = await createAdminClient().from('sending_settings')
    .select('paused, email_days, email_start, email_end, email_daily_limit, email_min_gap, queue_mode, linkedin_after_days, channel_rules').eq('tenant_id', tenantId).maybeSingle();
  if (!data) return DEFAULT_SENDING;
  return {
    paused: !!data.paused,
    email: {
      days: (data.email_days as number[] | null)?.length ? (data.email_days as number[]) : DEFAULT_HOURS.days,
      start: data.email_start ?? DEFAULT_HOURS.start, end: data.email_end ?? DEFAULT_HOURS.end,
      dailyLimit: data.email_daily_limit ?? 50, minGap: data.email_min_gap ?? 0,
    },
    queue: {
      mode: data.queue_mode === 'separate' ? 'separate' : 'sequence',
      linkedinAfterDays: data.linkedin_after_days ?? 2,
      channelRules: (data.channel_rules as string | null)?.trim() || DEFAULT_CHANNEL_RULES,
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

/** Har ett mejl faktiskt gått ut till personen (inte bara schemalagts)? Avgör om LinkedIn-texten får hänvisa till mejlet. */
export async function emailSentTo(tenantId: string, contactId: string | null | undefined, before = new Date()) {
  if (!contactId) return false;
  const { count } = await createAdminClient().from('email_sends').select('id', { count: 'exact', head: true })
    .eq('tenant_id', tenantId).eq('contact_id', contactId).lte('sent_at', before.toISOString());
  return (count ?? 0) > 0;
}
