-- Regler för utskick per kund: global paus, mejlens tidsfönster och gränser. LinkedIn-reglerna ligger i linkedin_settings.
create table if not exists public.sending_settings (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  paused boolean not null default false,              -- stoppar alla utskick (mejl och LinkedIn)
  email_days smallint[] not null default '{1,2,3,4,5}', -- 0 = söndag … 6 = lördag
  email_start int not null default 510,                -- minuter efter midnatt, svensk tid (08:30)
  email_end int not null default 1020,                 -- 17:00
  email_daily_limit int not null default 50,           -- per avsändare och dag
  email_min_gap int not null default 0,                -- minuter mellan två mejl från samma avsändare
  updated_by text,
  updated_at timestamptz not null default now()
);
alter table public.sending_settings enable row level security;
revoke all on public.sending_settings from anon, authenticated;

alter table public.linkedin_settings add column if not exists days smallint[];
alter table public.linkedin_settings add column if not exists followups_in_window boolean not null default false;
