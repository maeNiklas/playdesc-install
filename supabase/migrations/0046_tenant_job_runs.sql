-- Jobbloggen per kund: varje schemalagt jobb loggar vad det gjorde och vilka fel det fick för respektive kund.
create table if not exists public.tenant_job_runs (
  id bigserial primary key,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  job text not null,
  status text not null check (status in ('ok', 'warning', 'error')),
  summary jsonb,
  error text,
  started_at timestamptz not null default now(),
  alerted boolean not null default false
);
create index if not exists tenant_job_runs_idx on public.tenant_job_runs (tenant_id, job, started_at desc);
create index if not exists tenant_job_runs_started_idx on public.tenant_job_runs (started_at);
alter table public.tenant_job_runs enable row level security;
drop policy if exists "members read" on public.tenant_job_runs;
create policy "members read" on public.tenant_job_runs for select to authenticated using (public.is_member(tenant_id));
