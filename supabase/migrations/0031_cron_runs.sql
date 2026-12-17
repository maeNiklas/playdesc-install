-- Logg över schemalagda jobb (utskick, CRM-synk) så att fel syns i Admin och kan larma.
create table if not exists public.cron_runs (
  id bigserial primary key,
  job text not null,
  status text not null check (status in ('ok', 'warning', 'error')),
  summary jsonb,
  error text,
  started_at timestamptz not null default now(),
  duration_ms integer,
  alerted boolean not null default false
);
create index if not exists cron_runs_job_idx on public.cron_runs (job, started_at desc);
alter table public.cron_runs enable row level security;
