alter table public.events
  add column if not exists cover_image_path text,
  add column if not exists invitation_image_path text;

alter table public.profiles
  add column if not exists avatar_image_path text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'tiketi-media',
  'tiketi-media',
  true,
  8388608,
  array['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif', 'image/heic', 'image/heif']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists tiketi_media_public_read on storage.objects;
create policy tiketi_media_public_read on storage.objects
for select to public
using (bucket_id = 'tiketi-media');

drop policy if exists tiketi_media_owner_insert on storage.objects;
create policy tiketi_media_owner_insert on storage.objects
for insert to authenticated
with check (
  bucket_id = 'tiketi-media'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop policy if exists tiketi_media_owner_update on storage.objects;
create policy tiketi_media_owner_update on storage.objects
for update to authenticated
using (
  bucket_id = 'tiketi-media'
  and (storage.foldername(name))[1] = (select auth.uid())::text
)
with check (
  bucket_id = 'tiketi-media'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop policy if exists tiketi_media_owner_delete on storage.objects;
create policy tiketi_media_owner_delete on storage.objects
for delete to authenticated
using (
  bucket_id = 'tiketi-media'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);
