-- Logg över allt som kommer in som signal till en kund – från Clay, webhookar, API och MCP – inklusive avvisade anrop.
create table if not exists public.signal_log (
  id bigserial primary key,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  received_at timestamptz not null default now(),
  channel text not null,            -- clay | webhook | api | mcp
  channel_ref text,                 -- webhookens namn, API-nyckelns namn, användaren (MCP)
  status text not null check (status in ('created', 'updated', 'duplicate', 'rejected', 'error')),
  event_id uuid references public.events(id) on delete set null,
  company_id uuid references public.companies(id) on delete set null,
  company_name text,
  title text,
  error text,
  payload jsonb
);
create index if not exists signal_log_tenant_idx on public.signal_log (tenant_id, received_at desc);
alter table public.signal_log enable row level security;
drop policy if exists "members read" on public.signal_log;
create policy "members read" on public.signal_log for select to authenticated using (public.is_member(tenant_id));
