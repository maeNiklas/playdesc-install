-- LinkedIn-mallar och utskickskö: meddelanden aktiveras till personer från en mall och skickas ett i taget,
-- med slumpad paus emellan, inom ett tidsfönster och ett dygnstak.
create table if not exists public.linkedin_templates (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null,
  note text,          -- valfri notering till kontaktförfrågan (max 300 tecken) när personen inte är kontakt
  message text not null,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists linkedin_templates_tenant_idx on public.linkedin_templates (tenant_id, created_at desc);
alter table public.linkedin_templates enable row level security;
revoke all on public.linkedin_templates from anon, authenticated;

create table if not exists public.linkedin_settings (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  daily_limit int not null default 30,
  window_start int not null default 480,   -- minuter efter midnatt, svensk tid (08:00)
  window_end int not null default 990,     -- 16:30
  min_gap int not null default 8,          -- minuter mellan två utskick (slumpas mellan min och max)
  max_gap int not null default 22,
  weekdays_only boolean not null default true,
  paused boolean not null default false,
  next_send_at timestamptz,
  updated_by text,
  updated_at timestamptz not null default now()
);
alter table public.linkedin_settings enable row level security;
revoke all on public.linkedin_settings from anon, authenticated;

alter table public.linkedin_outreach add column if not exists template_id uuid references public.linkedin_templates(id) on delete set null;
alter table public.linkedin_outreach add column if not exists queued_at timestamptz;
alter table public.linkedin_outreach drop constraint if exists linkedin_outreach_status_check;
alter table public.linkedin_outreach add constraint linkedin_outreach_status_check
  check (status in ('queued', 'invite_pending', 'message_scheduled', 'sending', 'message_sent', 'connected', 'expired', 'cancelled', 'failed'));
create index if not exists linkedin_outreach_queue_idx on public.linkedin_outreach (tenant_id, status, queued_at);
