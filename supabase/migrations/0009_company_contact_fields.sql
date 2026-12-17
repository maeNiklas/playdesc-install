-- Företagsregister: land och beskrivning. Kontakter: phone används som mobilnummer.
alter table public.companies add column if not exists country text, add column if not exists description text;
create index if not exists contacts_company_idx on public.contacts (company_id);
create index if not exists events_contact_idx on public.events (contact_id) where contact_id is not null;
create index if not exists events_company_idx on public.events (company_id, occurred_at desc);
