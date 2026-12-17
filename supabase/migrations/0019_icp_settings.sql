-- ICP-inställningar: diskvalificeringskriterier per kund och referensbolag (exempel på riktigt bra kunder)
-- som AI:n lär sig av vid fit-bedömning och sökning efter liknande bolag.
alter table public.tenant_context
  add column if not exists disqualifiers text,
  add column if not exists disqualifiers_updated_by text,
  add column if not exists disqualifiers_updated_at timestamptz;

alter table public.companies
  add column if not exists fit_disqualified boolean not null default false,
  add column if not exists fit_disqualified_reason text,
  add column if not exists is_reference boolean not null default false,
  add column if not exists reference_note text,
  add column if not exists reference_marked_by text,
  add column if not exists reference_marked_at timestamptz;
create index if not exists companies_reference_idx on public.companies (tenant_id) where is_reference;
