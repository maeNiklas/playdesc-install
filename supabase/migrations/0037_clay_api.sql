-- Clay via API-nyckel: körningens id hos Clay, så att resultatet kan hämtas senare.
alter table public.email_lookups add column if not exists run_id text;
