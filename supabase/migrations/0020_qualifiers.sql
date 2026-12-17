-- Kvalificeringskriterier per kund: egenskaper som ska ge extra hög fit-poäng.
alter table public.tenant_context
  add column if not exists qualifiers text,
  add column if not exists qualifiers_updated_by text,
  add column if not exists qualifiers_updated_at timestamptz;
alter table public.companies add column if not exists fit_qualifiers_met jsonb;
