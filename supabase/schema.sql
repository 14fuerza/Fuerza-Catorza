-- =============================================================================
-- FUERZA CATORZA — Supabase Database Schema & Row Level Security (RLS)
-- Safe to run multiple times (idempotent).
-- Run this first in Supabase Dashboard -> SQL Editor, then run storage_policies.sql.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Extensions
-- -----------------------------------------------------------------------------
create extension if not exists pgcrypto;

-- -----------------------------------------------------------------------------
-- 2. Tables
-- -----------------------------------------------------------------------------

-- User profiles & role assignments (NEVER allow users to self-escalate role)
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  display_name text not null default '',
  role text not null default 'visitor' check (role in ('visitor', 'editor', 'admin')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Albums
create table if not exists public.albums (
  id text primary key,
  name text not null check (char_length(trim(name)) between 1 and 100),
  category text not null default '' check (char_length(category) <= 50),
  description text not null default '' check (char_length(description) <= 2000),
  cover_path text,
  is_published boolean not null default true,
  sort_order integer not null default 0,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Photos
create table if not exists public.photos (
  id text primary key,
  album_id text not null references public.albums (id) on delete cascade,
  original_name text not null check (char_length(original_name) <= 255),
  caption text not null default '' check (char_length(caption) <= 200),
  storage_path text not null,
  thumb_path text not null,
  file_hash text,
  width integer check (width is null or width > 0),
  height integer check (height is null or height > 0),
  size_bytes integer check (size_bytes is null or size_bytes >= 0),
  mime_type text,
  is_published boolean not null default true,
  uploaded_by uuid references auth.users (id) on delete set null,
  uploaded_by_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists idx_photos_album_hash
  on public.photos (album_id, file_hash)
  where file_hash is not null;

create index if not exists idx_photos_album_created
  on public.photos (album_id, created_at desc);

create index if not exists idx_photos_uploaded_by
  on public.photos (uploaded_by);

-- Generation members (phone is kept private unless show_contact_public = true)
create table if not exists public.members (
  id text primary key,
  name text not null check (char_length(trim(name)) between 1 and 100),
  nick text not null default '' check (char_length(nick) <= 100),
  about text not null default '' check (char_length(about) <= 2000),
  ig text not null default '' check (char_length(ig) <= 40),
  phone text not null default '' check (char_length(phone) <= 40),
  show_contact_public boolean not null default false,
  photo_path text,
  user_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Brand & profile image slots (logo-school, logo-gen, profile)
create table if not exists public.site_assets (
  id text primary key check (char_length(id) between 1 and 60),
  storage_path text not null,
  label text not null default '',
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

-- Editable editorial copy blocks
create table if not exists public.site_texts (
  id text primary key check (char_length(id) between 1 and 60),
  value text not null default '' check (char_length(value) <= 4000),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- 3. Role Helpers (SECURITY DEFINER avoids recursive RLS evaluation)
-- -----------------------------------------------------------------------------
create or replace function public.current_user_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select role from public.profiles where id = auth.uid()),
    'visitor'
  );
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin'
  );
$$;

create or replace function public.is_contributor_or_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role in ('editor', 'admin')
  );
$$;

create or replace function public.is_editor_or_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role in ('editor', 'admin')
  );
$;

-- -----------------------------------------------------------------------------
-- 4. Triggers (updated_at, auto-profile creation, role-escalation guard)
-- -----------------------------------------------------------------------------
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_profiles_updated on public.profiles;
create trigger trg_profiles_updated before update on public.profiles
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_albums_updated on public.albums;
create trigger trg_albums_updated before update on public.albums
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_photos_updated on public.photos;
create trigger trg_photos_updated before update on public.photos
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_members_updated on public.members;
create trigger trg_members_updated before update on public.members
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_assets_updated on public.site_assets;
create trigger trg_assets_updated before update on public.site_assets
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_texts_updated on public.site_texts;
create trigger trg_texts_updated before update on public.site_texts
  for each row execute function public.touch_updated_at();

-- Prevent non-admin users from escalating their own role via UPDATE
create or replace function public.prevent_role_escalation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.role is distinct from old.role
     and auth.uid() is not null
     and auth.uid() <> '9497d583-bb0d-44c7-aace-fd0fb6d92668'::uuid then
    raise exception 'Only the Fuerza Catorza owner can change user roles.';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_profiles_role_guard on public.profiles;
create trigger trg_profiles_role_guard before update on public.profiles
  for each row execute function public.prevent_role_escalation();

-- Automatically create a visitor profile when a new auth user signs up
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, display_name, role)
  values (
    new.id,
    new.email,
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''), split_part(coalesce(new.email, ''), '@', 1), 'Member'),
    'visitor'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- -----------------------------------------------------------------------------
-- 5. Privacy-Safe Public Member View
-- Masks private phone numbers for anonymous visitors / non-admin viewers.
-- -----------------------------------------------------------------------------
create or replace view public.members_public
with (security_invoker = false)
as
select
  m.id,
  m.name,
  m.nick,
  m.about,
  m.ig,
  case
    when m.show_contact_public or public.is_admin() or m.user_id = auth.uid()
      then m.phone
    else ''
  end as phone,
  m.show_contact_public,
  m.photo_path,
  m.user_id,
  m.created_at,
  m.updated_at
from public.members m;

grant select on public.members_public to anon, authenticated;

-- -----------------------------------------------------------------------------
-- 6. Enable Row Level Security (RLS)
-- -----------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.albums enable row level security;
alter table public.photos enable row level security;
alter table public.members enable row level security;
alter table public.site_assets enable row level security;
alter table public.site_texts enable row level security;

-- PROFILES policies
drop policy if exists "profiles_select_own_or_admin" on public.profiles;
create policy "profiles_select_own_or_admin" on public.profiles
  for select using (auth.uid() = id or public.is_admin());

drop policy if exists "profiles_update_own_or_admin" on public.profiles;
create policy "profiles_update_own_or_admin" on public.profiles
  for update using (auth.uid() = id or public.is_admin())
  with check (auth.uid() = id or public.is_admin());

-- ALBUMS policies
drop policy if exists "albums_select_published_or_admin" on public.albums;
create policy "albums_select_published_or_admin" on public.albums
  for select using (is_published = true or public.is_editor_or_admin());

drop policy if exists "albums_admin_insert" on public.albums;
create policy "albums_admin_insert" on public.albums
  for insert with check (public.is_editor_or_admin());

drop policy if exists "albums_admin_update" on public.albums;
create policy "albums_admin_update" on public.albums
  for update using (public.is_editor_or_admin())
  with check (public.is_editor_or_admin());

drop policy if exists "albums_admin_delete" on public.albums;
create policy "albums_admin_delete" on public.albums
  for delete using (public.is_editor_or_admin());

-- PHOTOS policies
drop policy if exists "photos_select_published_or_owner_or_admin" on public.photos;
create policy "photos_select_published_or_owner_or_admin" on public.photos
  for select using (
    public.is_editor_or_admin()
    or uploaded_by = auth.uid()
    or (
      is_published = true
      and exists (
        select 1 from public.albums a
        where a.id = photos.album_id and a.is_published = true
      )
    )
  );

drop policy if exists "photos_insert_contributor_or_admin" on public.photos;
create policy "photos_insert_contributor_or_admin" on public.photos
  for insert with check (
    public.is_editor_or_admin()
    or (
      public.is_contributor_or_admin()
      and uploaded_by = auth.uid()
      and exists (
        select 1 from public.albums a
        where a.id = photos.album_id and a.is_published = true
      )
    )
  );

drop policy if exists "photos_update_owner_or_admin" on public.photos;
create policy "photos_update_owner_or_admin" on public.photos
  for update using (
    public.is_editor_or_admin()
    or (public.is_contributor_or_admin() and uploaded_by = auth.uid())
  )
  with check (
    public.is_admin()
    or (
      public.is_contributor_or_admin()
      and uploaded_by = auth.uid()
      and exists (
        select 1 from public.albums a
        where a.id = photos.album_id and a.is_published = true
      )
    )
  );

drop policy if exists "photos_delete_owner_or_admin" on public.photos;
create policy "photos_delete_owner_or_admin" on public.photos
  for delete using (
    public.is_admin()
    or (public.is_contributor_or_admin() and uploaded_by = auth.uid())
  );

-- MEMBERS policies
-- Note: direct SELECT on public.members is restricted to admins and row owners
-- so private phone numbers cannot be scraped via REST API.
-- Visitors read from public.members_public view instead.
drop policy if exists "members_select_owner_or_admin" on public.members;
create policy "members_select_owner_or_admin" on public.members
  for select using (public.is_editor_or_admin() or user_id = auth.uid());

drop policy if exists "members_insert_admin" on public.members;
create policy "members_insert_admin" on public.members
  for insert with check (public.is_editor_or_admin());

drop policy if exists "members_update_owner_or_admin" on public.members;
create policy "members_update_owner_or_admin" on public.members
  for update using (public.is_admin() or user_id = auth.uid())
  with check (public.is_admin() or user_id = auth.uid());

drop policy if exists "members_delete_admin" on public.members;
create policy "members_delete_admin" on public.members
  for delete using (public.is_editor_or_admin());

-- SITE_ASSETS policies
drop policy if exists "site_assets_public_select" on public.site_assets;
create policy "site_assets_public_select" on public.site_assets
  for select using (true);

drop policy if exists "site_assets_admin_write" on public.site_assets;
create policy "site_assets_admin_write" on public.site_assets
  for all using (public.is_editor_or_admin())
  with check (public.is_editor_or_admin());

-- SITE_TEXTS policies
drop policy if exists "site_texts_public_select" on public.site_texts;
create policy "site_texts_public_select" on public.site_texts
  for select using (true);

drop policy if exists "site_texts_admin_write" on public.site_texts;
create policy "site_texts_admin_write" on public.site_texts
  for all using (public.is_editor_or_admin())
  with check (public.is_editor_or_admin());

-- -----------------------------------------------------------------------------
-- 7. Seed Default Albums & Editorial Texts (idempotent)
-- -----------------------------------------------------------------------------
insert into public.albums (id, name, category, description, is_published, sort_order) values
  ('class',   'Class Memories',  'Class',   'Everyday moments, lessons, and milestones in class.', true, 0),
  ('arabic',  'Arabic Camp',     'Camp',    'Stories, language immersion, and brotherhood from Arabic Camp.', true, 1),
  ('english', 'English Camp',    'Camp',    'Speeches, teamwork, and highlights from English Camp.', true, 2),
  ('quran',   'Quran Camp',      'Camp',    'Reflection, recitation, and quiet growth from Quran Camp.', true, 3),
  ('dorm',    'Dorm Life',       'Dorm',    'Late-night talks, routines, and friendship inside the dorm.', true, 4),
  ('special', 'Special Moments', 'Moments', 'Events, celebrations, and milestones of Generation 14.', true, 5)
on conflict (id) do nothing;

insert into public.site_texts (id, value) values
  ('home',    'The official digital archive of Thariq Bin Ziyad Generation 14 — preserving our camps, dorm life, classroom memories, and shared journey.'),
  ('myself',  'Write your personal reflection or archivist note for Generation 14 here.'),
  ('fuerza',  'Every published album of Generation 14. Browse by category, search titles, or open an album to explore and contribute photos.'),
  ('arabic',  'Stories and photos from Arabic Camp.'),
  ('english', 'Stories and photos from English Camp.'),
  ('quran',   'Stories and photos from Quran Camp.'),
  ('dorm',    'Daily life and lasting memories from the dorm.'),
  ('class',   'Class memories and academic milestones.')
on conflict (id) do nothing;

-- =============================================================================
-- After signing up your own account on the website, promote yourself to admin:
--   UPDATE public.profiles SET role = 'admin' WHERE email = 'your-email@example.com';
-- =============================================================================
