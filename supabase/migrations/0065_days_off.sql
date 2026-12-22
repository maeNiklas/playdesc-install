-- Stoppdagar: dagar då varken mejl eller LinkedIn skickas. Helgdagar väljs per namn (gäller varje år), övriga dagar som perioder.
alter table public.sending_settings add column if not exists holidays_off text[] not null default '{}';
create table if not exists public.sending_days_off (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  from_date date not null,
  to_date date not null,
  label text,
  created_by text,
  created_at timestamptz not null default now(),
  check (to_date >= from_date and to_date - from_date <= 366)
);
create index if not exists sending_days_off_tenant_idx on public.sending_days_off (tenant_id, to_date);
alter table public.sending_days_off enable row level security;
revoke all on public.sending_days_off from anon, authenticated;
grant select, insert, update, delete on public.sending_days_off to service_role;
