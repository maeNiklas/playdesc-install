-- Clay-knappen finns nu i två varianter: hitta e-post och hitta LinkedIn-URL.
alter table public.email_lookups add column if not exists kind text not null default 'email';
alter table public.email_lookups add column if not exists value text;
alter table public.contacts add column if not exists linkedin_lookup_status text;
alter table public.contacts add column if not exists linkedin_lookup_at timestamptz;
