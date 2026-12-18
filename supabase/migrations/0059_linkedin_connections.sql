-- Nya LinkedIn-kontakter som upptäckts (någon har accepterat en förfrågan eller blivit kontakt), för inboxen.
-- baseline = fanns redan när bevakningen startade, visas inte som ny.
create table if not exists public.linkedin_connections (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  profile_key text not null,
  profile_url text,
  name text,
  title text,
  picture text,
  contact_id uuid references public.contacts(id) on delete set null,
  outreach_id uuid references public.linkedin_outreach(id) on delete set null,
  baseline boolean not null default false,
  first_seen_at timestamptz not null default now(),
  unique (tenant_id, profile_key)
);
create index if not exists linkedin_connections_new_idx on public.linkedin_connections (tenant_id, baseline, first_seen_at desc);
alter table public.linkedin_connections enable row level security;
revoke all on public.linkedin_connections from anon, authenticated;
