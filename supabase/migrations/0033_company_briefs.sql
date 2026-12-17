-- "Before you reach out": sammanställning från CRM, mejl, LinkedIn, webb och playdesc inför en kontakt.
create table if not exists public.company_briefs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  created_by text not null,
  created_at timestamptz not null default now(),
  verdict text not null default 'go' check (verdict in ('go', 'caution', 'stop')),
  content jsonb not null default '{}'::jsonb,
  sources jsonb not null default '[]'::jsonb
);
create index if not exists company_briefs_company_idx on public.company_briefs (tenant_id, company_id, created_at desc);
alter table public.company_briefs enable row level security;
drop policy if exists "members read" on public.company_briefs;
create policy "members read" on public.company_briefs for select to authenticated using (public.is_member(tenant_id));
