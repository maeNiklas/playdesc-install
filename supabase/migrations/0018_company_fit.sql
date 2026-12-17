-- AI-bedömning av hur väl ett bolag passar kundens erbjudande/ICP, baserad på webbsökning.
alter table public.companies
  add column if not exists fit_score int check (fit_score between 0 and 100),
  add column if not exists fit_grade text check (fit_grade in ('A', 'B', 'C', 'D')),
  add column if not exists fit_summary text,
  add column if not exists fit_reasons jsonb,
  add column if not exists fit_sources jsonb,
  add column if not exists fit_evaluated_at timestamptz,
  add column if not exists fit_evaluated_by text;
create index if not exists companies_fit_idx on public.companies (tenant_id, fit_score desc nulls last);
