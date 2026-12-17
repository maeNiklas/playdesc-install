-- Bokslutssiffror från allabolag.se: organisationsnummer, senaste årets omsättning och resultat (i tkr),
-- och om omsättningen stämmer med ICP-beskrivningen i Context (ger extra poäng i fit-betyget).
alter table public.companies add column if not exists org_number text;
alter table public.companies add column if not exists revenue_tkr bigint;
alter table public.companies add column if not exists profit_tkr bigint;
alter table public.companies add column if not exists financial_year text;
alter table public.companies add column if not exists financials_source_url text;
alter table public.companies add column if not exists financials_at timestamptz;
alter table public.companies add column if not exists financials_by text;
alter table public.companies add column if not exists revenue_icp_match boolean;
alter table public.companies add column if not exists revenue_icp_note text;
-- Poäng som lagts till fit-betyget för bekräftad omsättning (så att den kan räknas om utan att dubbleras).
alter table public.companies add column if not exists fit_revenue_bonus int not null default 0;
