-- Signalintag: val av kanaler, fältmappning per webhook, matchningsregler och granskningsflöde.
alter table public.tenants add column if not exists intake jsonb not null default '{}'::jsonb;
alter table public.webhooks add column if not exists mapping jsonb;

alter table public.events add column if not exists subject text not null default 'company';
alter table public.events drop constraint if exists events_subject_check;
alter table public.events add constraint events_subject_check check (subject in ('company', 'contact'));
alter table public.events add column if not exists details jsonb;
alter table public.events add column if not exists match jsonb;
alter table public.events add column if not exists review_status text;
alter table public.events drop constraint if exists events_review_status_check;
alter table public.events add constraint events_review_status_check check (review_status is null or review_status in ('pending', 'ok'));
alter table public.events add column if not exists reviewed_by text;
alter table public.events add column if not exists reviewed_at timestamptz;
create index if not exists events_review_idx on public.events (tenant_id, review_status, received_at desc) where review_status = 'pending';

alter table public.signal_log add column if not exists resolved_by text;
alter table public.signal_log add column if not exists resolved_at timestamptz;
