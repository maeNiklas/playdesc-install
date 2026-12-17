-- Kommunikation skrivs bara på svenska eller engelska. Svenska är standard.
alter table public.tenants alter column email_language set default 'Swedish';
update public.tenants set email_language = 'Swedish' where email_language is distinct from 'Swedish';
-- Kontakter med ett annat språk än svenska/engelska följer standardspråket.
update public.contacts set email_language = null where email_language is not null and email_language not in ('Swedish', 'English');
