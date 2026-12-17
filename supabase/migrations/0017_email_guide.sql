-- Mejlinstruktioner per kund (markdown) som AI:n följer när den skriver mejl åt alla användare.
alter table public.tenant_context
  add column if not exists email_guide text,
  add column if not exists email_guide_name text,
  add column if not exists email_guide_updated_by text,
  add column if not exists email_guide_updated_at timestamptz;
