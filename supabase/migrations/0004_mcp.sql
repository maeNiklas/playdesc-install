-- Personliga MCP-länkar (för Claude/ChatGPT-connectors). Läses bara av servern.
create table public.mcp_tokens (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  user_email text not null,
  token_hash text not null unique,
  token_enc text not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  use_count int not null default 0,
  unique (tenant_id, user_email)
);
alter table public.mcp_tokens enable row level security;
revoke all on public.mcp_tokens from anon, authenticated;
