create table if not exists public.templates (
  id uuid primary key default gen_random_uuid(),
  nom text not null check (length(btrim(nom)) > 0),
  categorie text not null check (categorie in ('mariage', 'église', 'anniversaire', 'conférence', 'concert')),
  fond text not null,
  image_fond text,
  elements jsonb not null default '[]'::jsonb
    check (jsonb_typeof(elements) = 'array'),
  cree_par uuid not null references auth.users(id) on delete cascade,
  "public" boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.templates enable row level security;

grant select on public.templates to anon;
grant select, insert, update on public.templates to authenticated;

drop policy if exists templates_read_public_or_own on public.templates;
create policy templates_read_public_or_own on public.templates
for select to anon, authenticated
using ("public" or cree_par = auth.uid());

drop policy if exists templates_insert_own_or_admin_public on public.templates;
create policy templates_insert_own_or_admin_public on public.templates
for insert to authenticated
with check (
  cree_par = auth.uid()
  and (
    not "public"
    or (select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
  )
);

drop policy if exists templates_update_own_private_or_admin_public on public.templates;
create policy templates_update_own_private_or_admin_public on public.templates
for update to authenticated
using (
  (not "public" and cree_par = auth.uid())
  or ("public" and (select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
)
with check (
  (not "public" and cree_par = auth.uid())
  or (select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
);

create table if not exists public.invites_liste (
  id uuid primary key default gen_random_uuid(),
  evenement_id uuid not null references public.events(id) on delete cascade,
  nom text not null check (length(btrim(nom)) > 0),
  whatsapp text,
  email text,
  places integer not null default 1 check (places > 0),
  statut_envoi text not null default 'non_envoye'
    check (statut_envoi in ('non_envoye', 'envoye')),
  created_at timestamptz not null default now(),
  check (
    nullif(btrim(whatsapp), '') is not null
    or nullif(btrim(email), '') is not null
  )
);

create index if not exists invites_liste_evenement_created_idx
  on public.invites_liste (evenement_id, created_at);

alter table public.invites_liste enable row level security;

grant select, insert, update, delete on public.invites_liste to authenticated;

drop policy if exists invites_liste_manage_event_organizer on public.invites_liste;
create policy invites_liste_manage_event_organizer on public.invites_liste
for all to authenticated
using (
  exists (
    select 1
    from public.events as event
    where event.id = invites_liste.evenement_id
      and event.organizer_id = auth.uid()
  )
)
with check (
  exists (
    select 1
    from public.events as event
    where event.id = invites_liste.evenement_id
      and event.organizer_id = auth.uid()
  )
);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'templates',
  'templates',
  true,
  8388608,
  array['image/jpeg', 'image/png', 'image/webp', 'image/avif']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists templates_storage_public_read on storage.objects;
create policy templates_storage_public_read on storage.objects
for select to public
using (bucket_id = 'templates');

drop policy if exists templates_storage_owner_or_admin_insert on storage.objects;
create policy templates_storage_owner_or_admin_insert on storage.objects
for insert to authenticated
with check (
  bucket_id = 'templates'
  and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or (select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
  )
);

drop policy if exists templates_storage_owner_or_admin_update on storage.objects;
create policy templates_storage_owner_or_admin_update on storage.objects
for update to authenticated
using (
  bucket_id = 'templates'
  and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or (select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
  )
)
with check (
  bucket_id = 'templates'
  and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or (select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
  )
);

drop policy if exists templates_storage_owner_or_admin_delete on storage.objects;
create policy templates_storage_owner_or_admin_delete on storage.objects
for delete to authenticated
using (
  bucket_id = 'templates'
  and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or (select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
  )
);
