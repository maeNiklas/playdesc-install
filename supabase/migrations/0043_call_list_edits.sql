-- Ringlistan: borttagna bolag/personer och telefonsökning via Clay.
create table if not exists public.call_list_hidden (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  kind text not null check (kind in ('company', 'contact')),
  ref_id uuid not null,
  hidden_at timestamptz not null default now(),
  primary key (tenant_id, kind, ref_id)
);
alter table public.call_list_hidden enable row level security;
drop policy if exists "members read" on public.call_list_hidden;
create policy "members read" on public.call_list_hidden for select to authenticated using (public.is_member(tenant_id));

alter table public.contacts add column if not exists phone_lookup_status text;
alter table public.contacts add column if not exists phone_lookup_at timestamptz;
