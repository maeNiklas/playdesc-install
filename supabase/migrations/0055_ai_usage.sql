-- AI-förbrukning per anrop (tokens, webbsökningar och uppskattad kostnad i USD).
-- Används för att räkna ner ett uppskattat kreditsaldo per AI-leverantör på startsidan.
create table if not exists public.ai_usage (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  provider text not null check (provider in ('openai', 'anthropic')),
  model text,
  feature text,
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  searches int not null default 0,
  cost_usd numeric(12, 6) not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists ai_usage_tenant_provider_idx on public.ai_usage (tenant_id, provider, created_at desc);
alter table public.ai_usage enable row level security;
revoke all on public.ai_usage from anon, authenticated;
