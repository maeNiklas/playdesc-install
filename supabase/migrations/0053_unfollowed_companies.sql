-- Bolag som användaren slutat följa: tas ur Signal Sourcing och samlas i en egen lista under Companies.
alter table public.companies add column if not exists unfollowed_at timestamptz;
alter table public.companies add column if not exists unfollowed_by text;
create index if not exists companies_tenant_unfollowed_idx on public.companies (tenant_id, unfollowed_at desc) where unfollowed_at is not null;
