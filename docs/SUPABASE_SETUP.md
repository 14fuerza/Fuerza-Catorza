# Supabase Setup & Collaboration Guide — Fuerza Catorza

Fuerza Catorza runs cleanly out-of-the-box in **Local Mode** (browser IndexedDB) with zero setup required. To enable **shared multi-device collaboration**, user accounts, and role-based permissions, connect a free Supabase project using the steps below.

---

## 1. Create a Supabase Project

1. Sign in at [supabase.com](https://supabase.com) and create a new project.
2. Choose a region close to Indonesia (e.g., **Southeast Asia / Singapore — `ap-southeast-1`**).
3. Wait for the database to finish provisioning.

## 2. Run Database Schema & RLS Policies

1. Open **Supabase Dashboard → SQL Editor → New query**.
2. Paste the full contents of [`supabase/schema.sql`](../supabase/schema.sql) and click **Run**.
3. Open a second query, paste [`supabase/storage_policies.sql`](../supabase/storage_policies.sql), and click **Run**.

Both scripts are **idempotent** (safe to re-run).

What gets created:
- **Tables:** `profiles`, `albums`, `photos`, `members`, `site_assets`, `site_texts`
- **Public privacy view:** `members_public` (masks member phone numbers unless opted-in or admin)
- **Storage buckets:** `archive-photos` (10 MB max, WebP/JPEG/PNG) and `archive-assets` (5 MB max, WebP/JPEG/PNG)
- **Seeded albums:** `class`, `arabic`, `english`, `quran`, `dorm`, `special`
- **Row Level Security (RLS):** Enabled on every table and storage bucket

## 3. Configure Frontend Credentials Safely

1. In Supabase Dashboard, go to **Project Settings → API**.
2. Copy:
   - **Project URL** (`https://<project-ref>.supabase.co`)
   - **anon public** key (or **publishable** key `sb_publishable_...`)

> **SECURITY RULE:** NEVER copy or commit the **`service_role`** key or `sb_secret_*` key into `js/config.js` or any frontend file. The app actively inspects keys and blocks `service_role` keys programmatically.

### Option A — Test First via the In-App Panel
1. Open the website and click **Cloud Setup** in the banner or footer.
2. Paste the Project URL and **anon/publishable** key.
3. Click **Test connection**, then **Save & connect**.

### Option B — Publish Permanently for All Visitors (GitHub Pages)
Edit [`js/config.js`](../js/config.js):
```js
export const DEFAULT_CONFIG = Object.freeze({
  appName: 'Fuerza Catorza',
  generationLabel: 'Thariq Bin Ziyad · Generation 14',
  SUPABASE_URL: 'https://YOUR-PROJECT-REF.supabase.co',
  SUPABASE_ANON_KEY: 'YOUR-PUBLIC-ANON-KEY',
  PHOTO_BUCKET: 'archive-photos',
  ASSET_BUCKET: 'archive-assets',
  SUPABASE_CDN_URL: 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm',
});
```
Commit and push to `main` so GitHub Pages deploys the connected site for everyone.

## 4. Configure Auth Redirect URLs

In **Supabase Dashboard → Authentication → URL Configuration**:
- **Site URL:** `https://14fuerza.github.io/Fuerza-Catorza/`
- **Redirect URLs:** Add `https://14fuerza.github.io/Fuerza-Catorza/**` and `http://localhost:*/**` (for local testing).

## 5. Promote Your First Administrator

New accounts default to **`visitor`** (read-only) so strangers cannot modify your archive.

1. Open your site, click **Sign In → Create Account**, and register your email.
2. Confirm your email if email confirmation is enabled in Supabase.
3. In **Supabase SQL Editor**, promote your account to `admin`:
   ```sql
   UPDATE public.profiles
   SET role = 'admin'
   WHERE email = 'your-email@example.com';
   ```
4. Refresh the site. You will now see the **Admin** badge and the **Manage Collaborator Roles** panel inside **Account**.

## 6. Role Permissions Matrix

| Action | Visitor (Public / Read-only) | Contributor | Admin |
|---|:---:|:---:|:---:|
| View published albums & photos | Yes | Yes | Yes |
| View public member directory (phone masked) | Yes | Yes | Yes (full phone visible) |
| Upload photos to published albums | — | Yes | Yes |
| Edit caption / move / delete **own** photos | — | Yes | Yes |
| Edit / move / delete **any** photo | — | — | Yes |
| Create, edit, publish/unpublish, delete albums | — | — | Yes |
| Set album cover | — | — | Yes |
| Add, edit, remove members | — | — | Yes |
| Upload school/generation logos & edit site texts | — | — | Yes |
| Promote/demote user roles | — | — | Yes |

## 7. Migrate Existing Local Browser Data

If you already uploaded photos in the original single-file website on your browser:
1. Open the updated site (your IndexedDB `fuerza-catorza` data is preserved automatically).
2. Connect Supabase and sign in as an **Admin**.
3. Open **Account → Migrate local data**.
4. Albums, photos, emblems, texts, and member profiles from your browser will be uploaded to Supabase. Existing local records stay untouched until you clear them.
