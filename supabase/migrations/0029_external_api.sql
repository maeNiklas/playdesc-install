-- API för kundens egna system: API-nycklar, externa id:n och aktiviteter.
create table if not exists public.api_keys (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null,
  source text not null,
  key_hash text not null unique,
  key_prefix text not null,
  created_by text,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  use_count int not null default 0,
  revoked_at timestamptz
);
create index if not exists api_keys_tenant_idx on public.api_keys (tenant_id, created_at);
alter table public.api_keys enable row level security;
revoke all on public.api_keys from anon, authenticated;

alter table public.companies add column if not exists external_source text, add column if not exists external_id text;
create unique index if not exists companies_tenant_external_uidx on public.companies (tenant_id, external_source, external_id);
alter table public.contacts add column if not exists external_source text, add column if not exists external_id text;
create unique index if not exists contacts_tenant_external_uidx on public.contacts (tenant_id, external_source, external_id);
alter table public.events add column if not exists external_source text, add column if not exists external_id text;
create unique index if not exists events_tenant_external_uidx on public.events (tenant_id, external_source, external_id);

create table if not exists public.activities (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  company_id uuid references public.companies(id) on delete cascade,
  contact_id uuid references public.contacts(id) on delete set null,
  event_id uuid references public.events(id) on delete set null,
  source text not null default 'api',
  external_id text,
  type text not null check (type in ('email', 'call', 'meeting', 'linkedin', 'note', 'task', 'other')),
  direction text check (direction is null or direction in ('outbound', 'inbound')),
  subject text,
  note text,
  outcome text,
  actor text,
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create unique index if not exists activities_tenant_external_uidx on public.activities (tenant_id, source, external_id);
create index if not exists activities_company_idx on public.activities (tenant_id, company_id, occurred_at desc);
alter table public.activities enable row level security;
drop policy if exists "tenant data" on public.activities;
create policy "tenant data" on public.activities for all to authenticated using (public.is_member(tenant_id)) with check (public.is_member(tenant_id));
