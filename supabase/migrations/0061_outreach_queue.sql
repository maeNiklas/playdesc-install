-- Outreach-kön: hur mejl och LinkedIn hänger ihop, och personer man valt att hoppa över.
alter table public.sending_settings add column if not exists queue_mode text not null default 'sequence';      -- 'sequence' | 'separate'
alter table public.sending_settings add column if not exists linkedin_after_days int not null default 2;       -- i en sekvens: LinkedIn går ut X dagar efter mejlet
alter table public.sending_settings add column if not exists channel_rules text;                               -- fri text: hur kanalerna hänvisar till varandra

-- LinkedIn-texter som hänvisar till mejlet har en reservversion som används om inget mejl hunnit gå ut.
alter table public.linkedin_outreach add column if not exists invite_note_no_email text;
alter table public.linkedin_outreach add column if not exists message_no_email text;
alter table public.linkedin_outreach add column if not exists not_before timestamptz;                           -- köad rad väntar till denna tid

create table if not exists public.outreach_skips (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  skipped_by text,
  until timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (tenant_id, contact_id)
);
alter table public.outreach_skips enable row level security;
revoke all on public.outreach_skips from anon, authenticated;
