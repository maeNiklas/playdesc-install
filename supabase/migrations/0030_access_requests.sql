-- Förfrågningar om tillgång till källkoden (formuläret på den publika startsidan).
create table if not exists public.access_requests (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  company text not null,
  role text,
  email text not null,
  linkedin_url text not null,
  github_username text not null,
  github_owner text,
  repo_name text,
  message text,
  status text not null default 'new' check (status in ('new', 'invited', 'declined')),
  handled_by text,
  handled_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists access_requests_created_idx on public.access_requests (created_at desc);
create index if not exists access_requests_email_idx on public.access_requests (email);
-- Bara servern (service role) läser och skriver – inga policies för inloggade användare.
alter table public.access_requests enable row level security;
