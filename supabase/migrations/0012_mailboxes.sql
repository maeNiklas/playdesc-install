-- Användarnas anslutna e-postkonton (Gmail / Microsoft 365) för att skicka mejl från playDesc.
-- Token lagras krypterade och läses bara av servern.
create table public.user_mailboxes (
  user_email text primary key check (user_email = lower(user_email)),
  provider text not null check (provider in ('google', 'microsoft')),
  mailbox_address text not null,
  refresh_token_enc text not null,
  access_token_enc text,
  access_expires_at timestamptz,
  connected_at timestamptz not null default now(),
  last_error text
);
alter table public.user_mailboxes enable row level security;
revoke all on public.user_mailboxes from anon, authenticated;

create table public.email_sends (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  user_email text not null,
  company_id uuid references public.companies(id) on delete set null,
  contact_id uuid references public.contacts(id) on delete set null,
  to_email text not null,
  subject text,
  provider text not null,
  provider_message_id text,
  sent_at timestamptz not null default now()
);
create index email_sends_tenant_idx on public.email_sends (tenant_id, sent_at desc);
alter table public.email_sends enable row level security;
create policy "tenant data" on public.email_sends for select to authenticated using (public.is_member(tenant_id));
