-- Signal Sourcing-audience: varje bolag kan läggas till eller tas bort från flödet på bolagssidan.
alter table public.companies add column if not exists in_sourcing boolean not null default false;
create index if not exists companies_tenant_in_sourcing_idx on public.companies (tenant_id) where in_sourcing;

alter table public.signal_sourcing drop constraint if exists signal_sourcing_target_check;
alter table public.signal_sourcing add constraint signal_sourcing_target_check check (target in ('fit', 'audience', 'list', 'all'));

-- Bolag från en tidigare sparad lista hamnar i audiencen.
update public.companies c set in_sourcing = true
  from public.signal_sourcing s where s.tenant_id = c.tenant_id and c.id = any(s.company_ids);
update public.signal_sourcing set target = 'audience' where target = 'list';
alter table public.signal_sourcing alter column target set default 'audience';
