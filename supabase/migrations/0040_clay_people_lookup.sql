-- Clay: hitta personer på ett företag ("Find People at Company").
create table if not exists public.people_lookups (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  run_id text,
  status text not null default 'pending' check (status in ('pending', 'found', 'not_found', 'error')),
  found int not null default 0,
  added int not null default 0,
  requested_by text,
  requested_at timestamptz not null default now(),
  completed_at timestamptz,
  error text,
  response jsonb
);
create index if not exists people_lookups_company on public.people_lookups (tenant_id, company_id, requested_at desc);
alter table public.people_lookups enable row level security;
drop policy if exists "members read" on public.people_lookups;
create policy "members read" on public.people_lookups for select to authenticated using (public.is_member(tenant_id));

alter table public.companies add column if not exists people_lookup_status text;
alter table public.companies add column if not exists people_lookup_at timestamptz;
