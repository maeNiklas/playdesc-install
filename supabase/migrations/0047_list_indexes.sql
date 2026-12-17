-- Snabbare listsidor (Contacts, Companies): sortering per kund utan att sortera alla rader.
create index if not exists contacts_tenant_name_idx on public.contacts (tenant_id, full_name);
create index if not exists companies_tenant_name_idx on public.companies (tenant_id, name);
create index if not exists companies_unscored_idx on public.companies (tenant_id, name) where fit_score is null;
