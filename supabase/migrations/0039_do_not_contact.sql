-- Personer som aldrig ska kontaktas (svartlista per kund). Visas med en block-ikon och anledningen.
create table if not exists public.do_not_contact (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  first_name text,
  last_name text,
  company_name text,
  email text,
  linkedin_url text,
  reason text not null,
  created_by text,
  created_at timestamptz not null default now()
);
create index if not exists do_not_contact_tenant on public.do_not_contact (tenant_id);
alter table public.do_not_contact enable row level security;
drop policy if exists "members read" on public.do_not_contact;
create policy "members read" on public.do_not_contact for select to authenticated using (public.is_member(tenant_id));
