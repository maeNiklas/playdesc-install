-- Schemalagda mejl (uppföljningar i sekvenser) som skickas automatiskt från användarens anslutna mejlkonto.
create table public.scheduled_emails (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  user_email text not null,
  mailbox_id uuid references public.user_mailboxes(id) on delete set null,
  company_id uuid references public.companies(id) on delete cascade,
  contact_id uuid references public.contacts(id) on delete cascade,
  to_email text not null,
  to_name text,
  subject text not null,
  body text not null,
  step int,
  send_at timestamptz not null,
  status text not null default 'scheduled' check (status in ('scheduled', 'sending', 'sent', 'failed', 'cancelled')),
  attempts int not null default 0,
  error text,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);
create index scheduled_emails_due_idx on public.scheduled_emails (send_at) where status = 'scheduled';
create index scheduled_emails_tenant_idx on public.scheduled_emails (tenant_id, contact_id, status);
alter table public.scheduled_emails enable row level security;
create policy "tenant data" on public.scheduled_emails for select to authenticated using (public.is_member(tenant_id));
