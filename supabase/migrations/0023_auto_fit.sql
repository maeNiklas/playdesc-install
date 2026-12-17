-- Automatisk ICP-bedömning när signaler kommer in: markerar när en bedömning begärts så att den inte körs dubbelt.
alter table public.companies add column if not exists fit_requested_at timestamptz;
