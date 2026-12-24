-- FUERZA CATORZA: three-tier access model (Admin / Editor / Visitor)
-- Run once in Supabase SQL Editor after deploying the updated frontend.
-- The existing owner account is the ONLY account allowed to assign roles.
begin;

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('visitor', 'editor', 'admin'));

-- Preserve existing contributor access by migrating it to Editor.
alter table public.profiles disable trigger trg_profiles_role_guard;
update public.profiles set role = 'editor' where role = 'contributor';
alter table public.profiles enable trigger trg_profiles_role_guard;

create or replace function public.is_editor_or_admin()
returns boolean language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role in ('editor', 'admin')
  );
$$;

-- Compatibility helper for any older policy still referencing this function.
create or replace function public.is_contributor_or_admin()
returns boolean language sql stable security definer set search_path = public
as $$ select public.is_editor_or_admin(); $$;

-- Only the site owner can change account roles. Editors and other admins cannot.
create or replace function public.prevent_role_escalation()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if new.role is distinct from old.role
     and auth.uid() <> '9497d583-bb0d-44c7-aace-fd0fb6d92668'::uuid then
    raise exception 'Only the Fuerza Catorza owner can change account roles.';
  end if;
  return new;
end;
$$;

-- Albums: Admin and Editor can create, edit, publish and delete.
drop policy if exists "albums_select_published_or_admin" on public.albums;
create policy "albums_select_published_or_admin" on public.albums
  for select using (is_published = true or public.is_editor_or_admin());
drop policy if exists "albums_admin_insert" on public.albums;
create policy "albums_admin_insert" on public.albums
  for insert with check (public.is_editor_or_admin());
drop policy if exists "albums_admin_update" on public.albums;
create policy "albums_admin_update" on public.albums
  for update using (public.is_editor_or_admin()) with check (public.is_editor_or_admin());
drop policy if exists "albums_admin_delete" on public.albums;
create policy "albums_admin_delete" on public.albums
  for delete using (public.is_editor_or_admin());

-- Photos: Editor has full editorial control; legacy contributor ownership policies are removed.
drop policy if exists "photos_select_published_or_owner_or_admin" on public.photos;
create policy "photos_select_published_or_owner_or_admin" on public.photos
  for select using (
    public.is_editor_or_admin()
    or uploaded_by = auth.uid()
    or (is_published = true and exists (
      select 1 from public.albums a where a.id = photos.album_id and a.is_published = true
    ))
  );
drop policy if exists "photos_insert_contributor_or_admin" on public.photos;
create policy "photos_insert_contributor_or_admin" on public.photos
  for insert with check (
    public.is_editor_or_admin()
    or (uploaded_by = auth.uid() and exists (
      select 1 from public.albums a where a.id = photos.album_id and a.is_published = true
    ))
  );
drop policy if exists "photos_update_owner_or_admin" on public.photos;
create policy "photos_update_owner_or_admin" on public.photos
  for update using (public.is_editor_or_admin() or uploaded_by = auth.uid())
  with check (public.is_editor_or_admin() or uploaded_by = auth.uid());
drop policy if exists "photos_delete_owner_or_admin" on public.photos;
create policy "photos_delete_owner_or_admin" on public.photos
  for delete using (public.is_editor_or_admin() or uploaded_by = auth.uid());

-- Members: Admin and Editor can manage the full directory.
drop policy if exists "members_select_owner_or_admin" on public.members;
create policy "members_select_owner_or_admin" on public.members
  for select using (public.is_editor_or_admin() or user_id = auth.uid());
drop policy if exists "members_insert_admin" on public.members;
create policy "members_insert_admin" on public.members
  for insert with check (public.is_editor_or_admin());
drop policy if exists "members_update_owner_or_admin" on public.members;
create policy "members_update_owner_or_admin" on public.members
  for update using (public.is_editor_or_admin() or user_id = auth.uid())
  with check (public.is_editor_or_admin() or user_id = auth.uid());
drop policy if exists "members_delete_admin" on public.members;
create policy "members_delete_admin" on public.members
  for delete using (public.is_editor_or_admin());

-- Branding and editorial text: Admin and Editor can update.
drop policy if exists "site_assets_admin_write" on public.site_assets;
create policy "site_assets_admin_write" on public.site_assets
  for all using (public.is_editor_or_admin()) with check (public.is_editor_or_admin());
drop policy if exists "site_texts_admin_write" on public.site_texts;
create policy "site_texts_admin_write" on public.site_texts
  for all using (public.is_editor_or_admin()) with check (public.is_editor_or_admin());


-- Storage bucket writes: Editor can manage archive photos and site assets.
drop policy if exists "archive_photos_insert_contributor_or_admin" on storage.objects;
create policy "archive_photos_insert_contributor_or_admin"
  on storage.objects for insert
  with check (bucket_id = 'archive-photos' and public.is_editor_or_admin());
drop policy if exists "archive_photos_update_owner_or_admin" on storage.objects;
create policy "archive_photos_update_owner_or_admin"
  on storage.objects for update
  using (bucket_id = 'archive-photos' and public.is_editor_or_admin())
  with check (bucket_id = 'archive-photos' and public.is_editor_or_admin());
drop policy if exists "archive_photos_delete_owner_or_admin" on storage.objects;
create policy "archive_photos_delete_owner_or_admin"
  on storage.objects for delete
  using (bucket_id = 'archive-photos' and public.is_editor_or_admin());

drop policy if exists "archive_assets_admin_insert" on storage.objects;
create policy "archive_assets_admin_insert" on storage.objects for insert
  with check (bucket_id = 'archive-assets' and public.is_editor_or_admin());
drop policy if exists "archive_assets_admin_update" on storage.objects;
create policy "archive_assets_admin_update" on storage.objects for update
  using (bucket_id = 'archive-assets' and public.is_editor_or_admin())
  with check (bucket_id = 'archive-assets' and public.is_editor_or_admin());
drop policy if exists "archive_assets_admin_delete" on storage.objects;
create policy "archive_assets_admin_delete" on storage.objects for delete
  using (bucket_id = 'archive-assets' and public.is_editor_or_admin());

commit;
