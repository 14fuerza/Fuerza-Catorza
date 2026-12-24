-- =============================================================================
-- FUERZA CATORZA — Supabase Storage Buckets & Object Policies
-- Run AFTER supabase/schema.sql in Supabase Dashboard -> SQL Editor.
-- Safe to run multiple times (idempotent).
-- =============================================================================

-- 1. Create public-read storage buckets with size and MIME restrictions
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  (
    'archive-photos',
    'archive-photos',
    true,
    20971520, -- 20 MB per original photo/thumbnail/cover
    array['image/webp', 'image/jpeg', 'image/png']
  ),
  (
    'archive-assets',
    'archive-assets',
    true,
    5242880, -- 5 MB per logo/emblem/profile portrait
    array['image/webp', 'image/jpeg', 'image/png']
  )
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- 2. archive-photos policies
-- Visitors can read published photos (public bucket URLs serve CDN-cached images).
drop policy if exists "archive_photos_public_read" on storage.objects;
create policy "archive_photos_public_read"
  on storage.objects for select
  using (bucket_id = 'archive-photos');

-- Contributors upload strictly under their own folder: users/<uid>/...
-- Admins can upload anywhere inside archive-photos (including covers/<albumId>/...).
drop policy if exists "archive_photos_insert_contributor_or_admin" on storage.objects;
create policy "archive_photos_insert_contributor_or_admin"
  on storage.objects for insert
  with check (
    bucket_id = 'archive-photos'
    and (
      public.is_admin()
      or (
        public.is_contributor_or_admin()
        and (storage.foldername(name))[1] = 'users'
        and (storage.foldername(name))[2] = auth.uid()::text
      )
    )
  );

-- Contributors can update/delete ONLY objects inside their own users/<uid>/ folder.
-- Admins can update/delete any object in archive-photos.
drop policy if exists "archive_photos_update_owner_or_admin" on storage.objects;
create policy "archive_photos_update_owner_or_admin"
  on storage.objects for update
  using (
    bucket_id = 'archive-photos'
    and (
      public.is_admin()
      or (
        public.is_contributor_or_admin()
        and (storage.foldername(name))[1] = 'users'
        and (storage.foldername(name))[2] = auth.uid()::text
      )
    )
  )
  with check (
    bucket_id = 'archive-photos'
    and (
      public.is_admin()
      or (
        public.is_contributor_or_admin()
        and (storage.foldername(name))[1] = 'users'
        and (storage.foldername(name))[2] = auth.uid()::text
      )
    )
  );

drop policy if exists "archive_photos_delete_owner_or_admin" on storage.objects;
create policy "archive_photos_delete_owner_or_admin"
  on storage.objects for delete
  using (
    bucket_id = 'archive-photos'
    and (
      public.is_admin()
      or (
        public.is_contributor_or_admin()
        and (storage.foldername(name))[1] = 'users'
        and (storage.foldername(name))[2] = auth.uid()::text
      )
    )
  );

-- 3. archive-assets policies (school logo, generation emblem, profile photo, member avatars)
drop policy if exists "archive_assets_public_read" on storage.objects;
create policy "archive_assets_public_read"
  on storage.objects for select
  using (bucket_id = 'archive-assets');

drop policy if exists "archive_assets_admin_insert" on storage.objects;
create policy "archive_assets_admin_insert"
  on storage.objects for insert
  with check (bucket_id = 'archive-assets' and public.is_editor_or_admin());

drop policy if exists "archive_assets_admin_update" on storage.objects;
create policy "archive_assets_admin_update"
  on storage.objects for update
  using (bucket_id = 'archive-assets' and public.is_editor_or_admin())
  with check (bucket_id = 'archive-assets' and public.is_editor_or_admin());

drop policy if exists "archive_assets_admin_delete" on storage.objects;
create policy "archive_assets_admin_delete"
  on storage.objects for delete
  using (bucket_id = 'archive-assets' and public.is_editor_or_admin());
