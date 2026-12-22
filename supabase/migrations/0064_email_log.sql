-- Loggen över skickade mejl (sidan Sent emails): utskick + person, företag och första svaret efter utskicket.
-- Läses bara av servern, så att varje användare får se rätt saker. Mejltexten sparas inte – den hämtas ur användarens egen Skickat-mapp.
create or replace view public.email_log as
select s.id, s.tenant_id, s.user_email, s.from_address, s.to_email, s.subject, s.sent_at, s.provider, s.provider_message_id, s.reply_checked_at,
  s.contact_id, c.full_name as contact_name, c.title as contact_title, s.company_id, co.name as company_name,
  r.replied_at, r.snippet as reply_snippet
from public.email_sends s
left join public.contacts c on c.id = s.contact_id
left join public.companies co on co.id = s.company_id
left join lateral (
  select o.replied_at, o.snippet from public.outreach_replies o
  where o.tenant_id = s.tenant_id and o.channel = 'email'
    and (o.source_ref = s.id::text or (o.contact_id = s.contact_id and o.replied_at >= s.sent_at))
  order by o.replied_at limit 1
) r on true;
revoke all on public.email_log from public, anon, authenticated;
grant select on public.email_log to service_role;
