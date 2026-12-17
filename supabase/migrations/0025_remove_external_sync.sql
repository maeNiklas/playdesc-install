-- Tar bort Core-synken (externa id:n och kundstatus) som lades till i 0024.
drop index if exists public.companies_tenant_external_uidx;
drop index if exists public.contacts_tenant_external_uidx;
alter table public.companies
  drop constraint if exists companies_customer_status_check,
  drop column if exists external_source,
  drop column if exists external_id,
  drop column if exists external_synced_at,
  drop column if exists customer_status,
  drop column if exists customer_status_label,
  drop column if exists customer_status_updated_at;
alter table public.contacts
  drop column if exists external_source,
  drop column if exists external_id,
  drop column if exists external_synced_at;
