-- Signal Sourcing: ett automatiskt flöde som söker signaler på webben (OpenAI med webbsökning)
-- för utvalda bolag, med tak för antal bolag och tokens per dygn.
create table if not exists public.signal_sourcing (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  enabled boolean not null default false,
  target text not null default 'fit' check (target in ('fit', 'list', 'all')),
  fit_grades text[] not null default '{A,B}',
  company_list text,
  company_ids uuid[] not null default '{}',
  signal_types text[] not null default '{funding,hiring,leadership_change,expansion,acquisition,product_launch}',
  instructions text,
  lookback_days int not null default 30 check (lookback_days between 1 and 365),
  recheck_days int not null default 7 check (recheck_days between 1 and 365),
  companies_per_day int not null default 20 check (companies_per_day between 1 and 1000),
  max_tokens_per_day int not null default 300000 check (max_tokens_per_day between 1000 and 50000000),
  model text,
  updated_by text,
  updated_at timestamptz not null default now()
);
alter table public.signal_sourcing enable row level security;
revoke all on public.signal_sourcing from anon, authenticated;

create table if not exists public.signal_sourcing_runs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  company_id uuid references public.companies(id) on delete set null,
  company_name text,
  started_at timestamptz not null default now(),
  trigger text not null default 'cron',
  model text,
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  signals_found int not null default 0,
  signals_created int not null default 0,
  error text
);
create index if not exists signal_sourcing_runs_tenant_idx on public.signal_sourcing_runs (tenant_id, started_at desc);
alter table public.signal_sourcing_runs enable row level security;
revoke all on public.signal_sourcing_runs from anon, authenticated;

alter table public.companies add column if not exists sourced_at timestamptz;
create index if not exists companies_tenant_sourced_idx on public.companies (tenant_id, sourced_at nulls first);
