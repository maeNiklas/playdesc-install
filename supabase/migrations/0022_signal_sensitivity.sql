-- Signalkänslighet per kund (1 = bara starka signaler … 5 = alla) och signalens relevans mot "What to listen for".
alter table public.tenants add column if not exists signal_sensitivity int not null default 3 check (signal_sensitivity between 1 and 5);
alter table public.events add column if not exists relevance text check (relevance in ('strong', 'medium', 'weak'));
