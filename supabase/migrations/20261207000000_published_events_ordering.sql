create index if not exists events_published_event_date_idx
  on public.events (event_date)
  where status = 'published';
