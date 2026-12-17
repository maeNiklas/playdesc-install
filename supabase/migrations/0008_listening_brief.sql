-- "Vad vi lyssnar efter": ett markdown-dokument per kund som styr vilka signaler som är relevanta.
alter table public.tenant_context
  add column listening text,
  add column listening_name text,
  add column listening_updated_by text,
  add column listening_updated_at timestamptz;
