-- LinkupAPI (LinkedIn-data) som integration av typen 'data'.
alter table public.tenant_integrations drop constraint if exists tenant_integrations_provider_check;
alter table public.tenant_integrations add constraint tenant_integrations_provider_check
  check (provider in ('hubspot', 'attio', 'openai', 'anthropic', 'linkupapi'));
alter table public.tenant_integrations drop constraint if exists tenant_integrations_kind_check;
alter table public.tenant_integrations add constraint tenant_integrations_kind_check
  check (kind in ('crm', 'ai', 'data'));
