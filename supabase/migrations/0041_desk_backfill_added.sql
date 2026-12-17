-- Engångs: företag som lagts in manuellt (MCP/API) det senaste dygnet utan aktiva signaler hamnar i Opportunity Desk.
insert into public.events (tenant_id, company_id, source, type, title, summary, occurred_at, base_score, relevance, dedupe_key, raw, subject, details, match)
select c.tenant_id, c.id, 'ai_research', 'research_insight', 'Company added', 'Added via MCP or API.', now(), 5, 'strong',
       'added:backfill:' || c.id::text, '{"via":"backfill"}'::jsonb, 'company', '{"added_via":"MCP"}'::jsonb, '{"company":"id","contact":null,"notes":[]}'::jsonb
from public.companies c
where c.crm_id is null and c.external_source is null
  and (c.created_at >= now() - interval '1 day'
       or exists (select 1 from public.contacts p where p.company_id = c.id and p.created_at >= now() - interval '1 day'))
  and not exists (select 1 from public.contacts p where p.company_id = c.id and p.crm_id is not null)
  and not exists (select 1 from public.events e where e.company_id = c.id and e.status in ('new', 'seen'))
on conflict (tenant_id, dedupe_key) do nothing;
