-- Hyperfokus: bolag som bevakas tätare än andra, och interna anteckningar per bolag.
alter table public.companies add column if not exists hyperfocus_at timestamptz;
alter table public.companies add column if not exists hyperfocus_by text;
create index if not exists companies_hyperfocus_idx on public.companies (tenant_id, sourced_at) where hyperfocus_at is not null;
alter table public.signal_sourcing add column if not exists focus_recheck_days int not null default 1 check (focus_recheck_days between 1 and 365);
create table if not exists public.company_notes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  body text not null check (length(body) between 1 and 5000),
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz
);
create index if not exists company_notes_company_idx on public.company_notes (tenant_id, company_id, created_at desc);
alter table public.company_notes enable row level security;
revoke all on public.company_notes from anon, authenticated;
grant select, insert, update, delete on public.company_notes to service_role;
