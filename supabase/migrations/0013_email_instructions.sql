-- Dagar mellan mejl (standard per kund) och sparade skrivinstruktioner som förbättrar AI-mejlen över tid.
alter table public.tenants add column if not exists email_days_between int not null default 3 check (email_days_between between 1 and 30);

create table public.email_instructions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  contact_id uuid references public.contacts(id) on delete cascade,
  instruction text not null check (length(instruction) between 1 and 1000),
  created_by text,
  created_at timestamptz not null default now()
);
create index email_instructions_tenant_idx on public.email_instructions (tenant_id, created_at);
alter table public.email_instructions enable row level security;
create policy "tenant data" on public.email_instructions for all to authenticated
  using (public.is_member(tenant_id)) with check (public.is_member(tenant_id));
