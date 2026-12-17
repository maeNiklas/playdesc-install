-- Snabbare Opportunity Desk och Home.
create index if not exists events_tenant_received_idx on public.events (tenant_id, received_at desc);
create index if not exists events_tenant_status_idx on public.events (tenant_id, status);
