-- Clay som integration (hitta e-post), förfrågningar till Clay och status per kontakt.
alter table public.tenant_integrations drop constraint if exists tenant_integrations_provider_check;
alter table public.tenant_integrations add constraint tenant_integrations_provider_check
  check (provider in ('hubspot', 'attio', 'openai', 'anthropic', 'linkupapi', 'clay'));
alter table public.tenant_integrations drop constraint if exists tenant_integrations_kind_check;
alter table public.tenant_integrations add constraint tenant_integrations_kind_check
  check (kind in ('crm', 'ai', 'data', 'enrich'));

create table if not exists public.email_lookups (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  token text not null unique,
  provider text not null default 'clay',
  status text not null default 'pending' check (status in ('pending', 'found', 'not_found', 'error')),
  email text,
  requested_by text,
  requested_at timestamptz not null default now(),
  completed_at timestamptz,
  error text,
  response jsonb
);
create index if not exists email_lookups_contact on public.email_lookups (tenant_id, contact_id, requested_at desc);
alter table public.email_lookups enable row level security;

alter table public.contacts add column if not exists email_lookup_status text;
alter table public.contacts add column if not exists email_lookup_at timestamptz;
drop policy if exists "members read" on public.email_lookups;
create policy "members read" on public.email_lookups for select to authenticated using (public.is_member(tenant_id));
