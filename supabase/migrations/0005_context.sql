-- Kundkontext: fritext om kundens erbjudande, ICP, personas m.m. Används av AI och MCP.
create table public.tenant_context (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  fields jsonb not null default '{}'::jsonb,
  updated_by text,
  updated_at timestamptz not null default now()
);
alter table public.tenant_context enable row level security;
create policy "tenant data" on public.tenant_context for all to authenticated
  using (public.is_member(tenant_id)) with check (public.is_member(tenant_id));
