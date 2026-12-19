-- Svar från personer vi nått ut till (mejl och LinkedIn) – för statistiken på startsidan.
create table if not exists public.outreach_replies (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  contact_id uuid references public.contacts(id) on delete set null,
  channel text not null check (channel in ('email', 'linkedin')),
  source_ref text not null,          -- mejlets/konversationens id, så att samma svar inte räknas två gånger
  replied_at timestamptz not null,
  snippet text,
  created_at timestamptz not null default now(),
  unique (tenant_id, channel, source_ref)
);
create index if not exists outreach_replies_tenant_idx on public.outreach_replies (tenant_id, replied_at desc);
alter table public.outreach_replies enable row level security;
revoke all on public.outreach_replies from anon, authenticated;

alter table public.email_sends add column if not exists reply_checked_at timestamptz;
