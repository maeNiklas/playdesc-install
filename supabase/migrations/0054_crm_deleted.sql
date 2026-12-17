-- Bolag och kontakter som raderats i playdesc. CRM-synken hoppar över dem så att de inte kommer tillbaka,
-- och om kunden valt det raderas de också i det kopplade CRM:et.
create table if not exists public.crm_deleted (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  object text not null check (object in ('company', 'contact')),
  crm_id text,
  domain text,
  name text,
  provider text,
  deleted_at timestamptz not null default now(),
  deleted_by text,
  crm_deleted_at timestamptz,
  crm_error text
);
create unique index if not exists crm_deleted_tenant_object_crm_uidx on public.crm_deleted (tenant_id, object, crm_id);
create index if not exists crm_deleted_tenant_domain_idx on public.crm_deleted (tenant_id, domain) where domain is not null;
alter table public.crm_deleted enable row level security;
