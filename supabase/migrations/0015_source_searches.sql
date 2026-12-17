-- Source: webbsökningar via kundens AI-konto. Sparas så att teamet kan gå tillbaka till resultaten.
create table public.source_searches (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  user_email text not null,
  query text not null check (length(query) between 1 and 4000),
  result_text text,
  sources jsonb not null default '[]'::jsonb,
  provider text,
  created_at timestamptz not null default now()
);
create index source_searches_tenant_idx on public.source_searches (tenant_id, created_at desc);
alter table public.source_searches enable row level security;
create policy "tenant data" on public.source_searches for all to authenticated
  using (public.is_member(tenant_id)) with check (public.is_member(tenant_id));
