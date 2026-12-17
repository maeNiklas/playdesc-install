-- Webhook-URL:er per kund: flera per kund, var och en med eget syfte och egna standardvärden.
create table if not exists public.webhooks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null,
  description text,
  token_hash text not null unique,
  token_enc text not null,
  default_type text,
  default_relevance text check (default_relevance is null or default_relevance in ('strong', 'medium', 'weak')),
  active boolean not null default true,
  created_by text,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  use_count int not null default 0,
  signal_count int not null default 0,
  last_status text,
  last_error text
);
create index if not exists webhooks_tenant_idx on public.webhooks (tenant_id, created_at);
alter table public.webhooks enable row level security;
revoke all on public.webhooks from anon, authenticated;
