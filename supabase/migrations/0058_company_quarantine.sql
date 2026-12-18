-- Karantän för bolag: ingen på bolaget ska kontaktas, med en anledning som visas överallt.
alter table public.companies add column if not exists quarantined_at timestamptz;
alter table public.companies add column if not exists quarantine_reason text;
alter table public.companies add column if not exists quarantined_by text;
create index if not exists companies_quarantine_idx on public.companies (tenant_id) where quarantined_at is not null;
