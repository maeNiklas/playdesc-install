-- playDesk Opportunity Desk – flera kunder (tenants) med full dataseparation via RLS.

create extension if not exists pgcrypto;

create table public.platform_admins (
  email text primary key check (email = lower(email)),
  created_at timestamptz not null default now()
);
-- Första plattformsadmin skapas av scripts/migrate.mjs från BOOTSTRAP_ADMIN_EMAIL (se startsidans guide).

create table public.tenants (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique check (slug ~ '^[a-z0-9-]{2,60}$'),
  ingest_key text not null unique default encode(gen_random_bytes(24), 'hex'),
  created_at timestamptz not null default now()
);

create type public.member_role as enum ('superadmin', 'user');
create table public.memberships (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  email text not null check (email = lower(email)),
  full_name text,
  role public.member_role not null default 'user',
  created_at timestamptz not null default now(),
  unique (tenant_id, email)
);
create index memberships_email_idx on public.memberships (email);

create table public.companies (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null,
  domain text,
  hubspot_company_id text,
  owner_email text,
  icp_fit numeric not null default 1.0 check (icp_fit between 0 and 2),
  industry text,
  employees int,
  linkedin_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, domain),
  unique (tenant_id, hubspot_company_id)
);

create table public.contacts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  full_name text not null,
  title text,
  email text,
  phone text,
  linkedin_url text,
  created_at timestamptz not null default now()
);

create type public.event_source as enum ('clay','hubspot','api','manual','news','ai_research');
create type public.event_type as enum ('funding','hiring','leadership_change','expansion','acquisition',
  'product_launch','news','crm_activity','web_visit','research_insight','other');
create type public.event_status as enum ('new','seen','emailed','called','snoozed','dismissed');

create table public.events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  contact_id uuid references public.contacts(id) on delete set null,
  source public.event_source not null,
  type public.event_type not null default 'other',
  title text not null,
  summary text,
  url text,
  occurred_at timestamptz not null default now(),
  received_at timestamptz not null default now(),
  base_score numeric not null default 0,
  status public.event_status not null default 'new',
  snoozed_until timestamptz,
  handled_at timestamptz,
  dedupe_key text not null,
  raw jsonb,
  unique (tenant_id, dedupe_key)
);
create index events_tenant_idx on public.events (tenant_id, occurred_at desc);

create table public.event_actions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  user_email text not null,
  action public.event_status not null,
  created_at timestamptz not null default now()
);

create or replace function public.current_email() returns text
language sql stable as $$ select lower(coalesce(auth.jwt() ->> 'email', '')) $$;

create or replace function public.is_platform_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from platform_admins where email = public.current_email())
$$;

create or replace function public.is_member(t uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_platform_admin()
      or exists (select 1 from memberships where tenant_id = t and email = public.current_email())
$$;

create or replace function public.is_superadmin(t uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_platform_admin()
      or exists (select 1 from memberships where tenant_id = t and email = public.current_email() and role = 'superadmin')
$$;

alter table public.platform_admins enable row level security;
alter table public.tenants enable row level security;
alter table public.memberships enable row level security;
alter table public.companies enable row level security;
alter table public.contacts enable row level security;
alter table public.events enable row level security;
alter table public.event_actions enable row level security;

create policy "admins read admins" on public.platform_admins for select to authenticated using (public.is_platform_admin());
create policy "members read tenant" on public.tenants for select to authenticated using (public.is_member(id));
create policy "admins manage tenants" on public.tenants for all to authenticated using (public.is_platform_admin()) with check (public.is_platform_admin());
create policy "members read members" on public.memberships for select to authenticated using (public.is_member(tenant_id));
create policy "superadmins manage members" on public.memberships for all to authenticated
  using (public.is_superadmin(tenant_id)) with check (public.is_superadmin(tenant_id));

create policy "tenant data" on public.companies for all to authenticated using (public.is_member(tenant_id)) with check (public.is_member(tenant_id));
create policy "tenant data" on public.contacts for all to authenticated using (public.is_member(tenant_id)) with check (public.is_member(tenant_id));
create policy "tenant data" on public.events for all to authenticated using (public.is_member(tenant_id)) with check (public.is_member(tenant_id));
create policy "tenant data" on public.event_actions for all to authenticated using (public.is_member(tenant_id)) with check (public.is_member(tenant_id));

revoke select on public.tenants from anon, authenticated;
grant select (id, name, slug, created_at) on public.tenants to authenticated;
