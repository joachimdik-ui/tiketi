-- Seed Tiketi: cinq événements variés pour tester l'exploration, les détails et les billets.
-- Charger les couvertures dans tiketi-media sous
-- <organizer_id>/events/<event_id>/cover/<fichier> avant d'exécuter ce seed.
-- À exécuter dans Supabase SQL Editor après les migrations 20261201 à 20261206.
-- Les événements sont publiés et visibles dans l'application.

begin;

do $$
begin
  if not exists (
    select 1
    from auth.users
    where lower(email) = lower('joachimdik@gmail.com')
  ) then
    raise exception 'Compte organisateur introuvable dans Supabase Auth.';
  end if;
end;
$$;

with organizer as (
  select id
  from auth.users
  where lower(email) = lower('joachimdik@gmail.com')
  limit 1
),
seed_events (
  id, title, event_type, event_date, event_time, venue, description, ticket_currency, cover_file
) as (
  values
    (
      'e7000000-0000-4000-8000-000000000001'::uuid,
      'Kinshasa Jazz Nights',
      'Concert',
      date '2027-01-15',
      time '18:30',
      'Cercle Élaïs, Kinshasa',
      'Une soirée de jazz et de musique live au cœur de Kinshasa.',
      'USD',
      'kinshasa-jazz-nights.jpg'
    ),
    (
      'e7000000-0000-4000-8000-000000000002'::uuid,
      'Forum Innovation Numérique RDC',
      'Conférence',
      date '2027-01-22',
      time '09:00',
      'Pullman Kinshasa Grand Hotel',
      'Rencontres, conférences et échanges autour de l’innovation numérique.',
      'USD',
      'forum-innovation.jpg'
    ),
    (
      'e7000000-0000-4000-8000-000000000003'::uuid,
      'Salon Mariage & Élégance',
      'Mariage',
      date '2027-02-06',
      time '10:00',
      'Showbuzz, Kinshasa',
      'Créateurs, décoration et inspirations pour célébrer les grandes occasions.',
      'CDF',
      'salon-mariage.jpg'
    ),
    (
      'e7000000-0000-4000-8000-000000000004'::uuid,
      'Léopards - Aigles du Congo',
      'Match',
      date '2027-02-14',
      time '15:00',
      'Stade des Martyrs, Kinshasa',
      'Une grande rencontre de football à vivre dans les tribunes.',
      'CDF',
      'leopards-aigles.jpg'
    ),
    (
      'e7000000-0000-4000-8000-000000000005'::uuid,
      'Nuit Afrobeat',
      'Soirée',
      date '2027-02-20',
      time '20:00',
      'Le Capitol, Kinshasa',
      'Une nuit de musique afrobeat, de danse et de performances live.',
      'USD',
      'nuit-afrobeat.jpg'
    )
)
insert into public.events (
  id, organizer_id, title, event_type, event_date, event_time,
  venue, description, ticket_currency, status, cover_image_path
)
select
  seed_events.id, organizer.id, seed_events.title, seed_events.event_type,
  seed_events.event_date, seed_events.event_time, seed_events.venue,
  seed_events.description, seed_events.ticket_currency, 'published',
  organizer.id::text || '/events/' || seed_events.id::text || '/cover/' || seed_events.cover_file
from seed_events
cross join organizer
on conflict (id) do update set
  organizer_id = excluded.organizer_id,
  title = excluded.title,
  event_type = excluded.event_type,
  event_date = excluded.event_date,
  event_time = excluded.event_time,
  venue = excluded.venue,
  description = excluded.description,
  ticket_currency = excluded.ticket_currency,
  status = excluded.status,
  cover_image_path = excluded.cover_image_path,
  updated_at = now();

with seed_categories (event_id, name, price, stock_limit) as (
  values
    ('e7000000-0000-4000-8000-000000000001'::uuid, 'Standard', 15.00, 250),
    ('e7000000-0000-4000-8000-000000000001'::uuid, 'VIP', 35.00, 40),
    ('e7000000-0000-4000-8000-000000000002'::uuid, 'Participant', 10.00, 180),
    ('e7000000-0000-4000-8000-000000000002'::uuid, 'Accès privilégié', 25.00, 30),
    ('e7000000-0000-4000-8000-000000000003'::uuid, 'Entrée', 5000.00, 300),
    ('e7000000-0000-4000-8000-000000000003'::uuid, 'VIP', 15000.00, 50),
    ('e7000000-0000-4000-8000-000000000004'::uuid, 'Virage', 10000.00, 500),
    ('e7000000-0000-4000-8000-000000000004'::uuid, 'Tribune', 25000.00, 200),
    ('e7000000-0000-4000-8000-000000000005'::uuid, 'Regular', 12.00, 150),
    ('e7000000-0000-4000-8000-000000000005'::uuid, 'VIP', 30.00, 40)
)
insert into public.event_ticket_categories (event_id, name, price, stock_limit)
select event_id, name, price, stock_limit
from seed_categories
on conflict (event_id, name) do update set
  price = excluded.price,
  stock_limit = excluded.stock_limit;

commit;
