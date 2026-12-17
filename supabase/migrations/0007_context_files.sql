-- Uppladdade kontextfiler (markdown) per kund. Används av AI och MCP.
create table public.tenant_context_files (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null,
  content text not null,
  uploaded_by text,
  created_at timestamptz not null default now()
);
create index tenant_context_files_tenant_idx on public.tenant_context_files (tenant_id, created_at);
alter table public.tenant_context_files enable row level security;
create policy "tenant data" on public.tenant_context_files for all to authenticated
  using (public.is_member(tenant_id)) with check (public.is_member(tenant_id));
