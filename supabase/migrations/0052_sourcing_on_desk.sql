-- Signal Sourcing-träffar ska alltid synas i Opportunity Desk: märk de som redan hittats.
update public.events
   set details = coalesce(details, '{}'::jsonb) || '{"sourced_via":"Signal Sourcing"}'::jsonb
 where raw->>'via' = 'signal-sourcing'
   and (details is null or details->>'sourced_via' is null);
