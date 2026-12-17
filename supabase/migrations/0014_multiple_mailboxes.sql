-- Flera anslutna e-postkonton per användare (t.ex. Gmail + Microsoft 365), ett markerat som standard.
alter table public.user_mailboxes add column if not exists id uuid not null default gen_random_uuid();
alter table public.user_mailboxes add column if not exists is_default boolean not null default false;
alter table public.user_mailboxes drop constraint if exists user_mailboxes_pkey;
alter table public.user_mailboxes add primary key (id);
alter table public.user_mailboxes add constraint user_mailboxes_user_address_key unique (user_email, mailbox_address);
update public.user_mailboxes set is_default = true;
create index if not exists user_mailboxes_user_idx on public.user_mailboxes (user_email);

alter table public.email_sends add column if not exists from_address text;
