-- Mejlinställningar: standard per kund, kan skrivas över per kontakt.
alter table public.tenants
  add column if not exists email_language text not null default 'English',
  add column if not exists email_sequence_steps int not null default 1 check (email_sequence_steps between 1 and 6);
alter table public.contacts
  add column if not exists email_language text,
  add column if not exists email_sequence_steps int check (email_sequence_steps between 1 and 6);
