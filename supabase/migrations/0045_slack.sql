-- Slack: signaler postas i en Slack-kanal via Incoming Webhook.
alter table public.tenant_integrations drop constraint if exists tenant_integrations_provider_check;
alter table public.tenant_integrations add constraint tenant_integrations_provider_check
  check (provider in ('hubspot', 'attio', 'openai', 'anthropic', 'linkupapi', 'clay', 'slack'));
alter table public.tenant_integrations drop constraint if exists tenant_integrations_kind_check;
alter table public.tenant_integrations add constraint tenant_integrations_kind_check
  check (kind in ('crm', 'ai', 'data', 'enrich', 'notify'));
alter table public.events add column if not exists slack_sent_at timestamptz;
create index if not exists events_slack_pending on public.events (tenant_id, received_at) where slack_sent_at is null;
