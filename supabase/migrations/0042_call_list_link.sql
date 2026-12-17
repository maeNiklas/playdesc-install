-- Publik ringlista: hemlig länk per kund (ingen inloggning behövs).
alter table public.tenants add column if not exists call_list_token text unique;
alter table public.tenants add column if not exists call_list_created_at timestamptz;
