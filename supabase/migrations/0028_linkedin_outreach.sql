-- LinkedIn-utskick via LinkupAPI: kontaktförfrågan och meddelande (direkt, eller X dagar efter att förfrågan accepterats).
create table if not exists public.linkedin_outreach (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  company_id uuid references public.companies(id) on delete set null,
  contact_id uuid references public.contacts(id) on delete cascade,
  user_email text not null,
  profile_url text not null,
  status text not null default 'invite_pending'
    check (status in ('invite_pending', 'message_scheduled', 'sending', 'message_sent', 'connected', 'expired', 'cancelled', 'failed')),
  invite_note text,
  message text,
  delay_days int not null default 1,
  invited_at timestamptz,
  connected_at timestamptz,
  message_send_at timestamptz,
  message_sent_at timestamptz,
  last_checked_at timestamptz,
  attempts int not null default 0,
  error text,
  created_at timestamptz not null default now()
);
create index if not exists linkedin_outreach_due_idx on public.linkedin_outreach (status, message_send_at);
create index if not exists linkedin_outreach_contact_idx on public.linkedin_outreach (tenant_id, contact_id, created_at desc);
alter table public.linkedin_outreach enable row level security;
revoke all on public.linkedin_outreach from anon, authenticated;
