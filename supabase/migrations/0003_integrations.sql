-- Integrationer per kund (CRM och AI). Nycklar lagras krypterade och läses bara av servern.
create table public.tenant_integrations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  provider text not null check (provider in ('hubspot', 'attio', 'openai', 'anthropic')),
  kind text not null check (kind in ('crm', 'ai')),
  secret_enc text not null,
  secret_hint text,
  config jsonb not null default '{}'::jsonb,
  last_sync_at timestamptz,
  last_error text,
  connected_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, provider)
);
alter table public.tenant_integrations enable row level security;
revoke all on public.tenant_integrations from anon, authenticated;

alter table public.companies add column crm_id text, add column crm_url text, add column crm_synced_at timestamptz;
alter table public.companies add constraint companies_tenant_crm_unique unique (tenant_id, crm_id);
alter table public.contacts add column crm_id text;
alter table public.contacts add constraint contacts_tenant_crm_unique unique (tenant_id, crm_id);
alter table public.event_actions add column crm_logged boolean not null default false, add column crm_error text;
