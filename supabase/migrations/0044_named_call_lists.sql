-- Namngivna ringlistor (t.ex. "Maja"): bolag flyttas från huvudlistan till en egen lista med egen länk.
create table if not exists public.call_lists (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null,
  token text not null unique,
  created_by text,
  created_at timestamptz not null default now()
);
create index if not exists call_lists_tenant on public.call_lists (tenant_id, created_at desc);
alter table public.call_lists enable row level security;
drop policy if exists "members read" on public.call_lists;
create policy "members read" on public.call_lists for select to authenticated using (public.is_member(tenant_id));

create table if not exists public.call_list_items (
  list_id uuid not null references public.call_lists(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (list_id, company_id)
);
create index if not exists call_list_items_tenant on public.call_list_items (tenant_id, company_id);
alter table public.call_list_items enable row level security;
drop policy if exists "members read" on public.call_list_items;
create policy "members read" on public.call_list_items for select to authenticated using (public.is_member(tenant_id));
