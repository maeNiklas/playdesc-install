-- Originalkällorna bakom en research (mejl, CRM, LinkedIn, webb) – för "var kommer det här ifrån?" vid meddelanden.
-- Egen tabell utan läsrättighet för medlemmar: mejlutdrag får bara visas för den vars inkorg de kommer från (kontrolleras i servern).
create table if not exists public.company_brief_evidence (
  brief_id uuid primary key references public.company_briefs(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  evidence jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);
alter table public.company_brief_evidence enable row level security;
revoke all on public.company_brief_evidence from anon, authenticated;
