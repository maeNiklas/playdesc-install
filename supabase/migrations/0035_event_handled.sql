-- Ny status: en signal/opportunity som markerats som hanterad i Opportunity Desk.
alter type public.event_status add value if not exists 'handled';
