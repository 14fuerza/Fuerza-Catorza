# Supabase Setup & Collaboration Guide — Fuerza Catorza

Fuerza Catorza runs cleanly out-of-the-box in **Local Mode** (browser IndexedDB) with zero setup required. To enable **shared multi-device collaboration**, user accounts, and role-based permissions, connect a free Supabase project using the steps below.

---

## 1. Existing Supabase Project

This deployment is connected to the existing project `fuerza-catorza` (`smjirzeofyregxlakqdc`) in the Singapore region. Do not create a second project unless intentionally migrating.

## 1A. Create a Supabase Project (only if replacing the current project)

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

1. The live public Project URL and publishable key are already set in `js/config.js` for the current project.
2. Never replace the publishable key with a secret or service-role key.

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

In Supabase Authentication settings, set the Site URL to `https://14fuerza.github.io/Fuerza-Catorza/` and add that exact URL plus `https://14fuerza.github.io/Fuerza-Catorza/**` to the allowed redirect URLs.

In **Supabase Dashboard → Authentication → URL Configuration**:
- **Site URL:** `https://14fuerza.github.io/Fuerza-Catorza/`
- **Redirect URLs:** Add `https://14fuerza.github.io/Fuerza-Catorza/**` and `http://localhost:3000/**` (for local testing).

## 5. Enable Google Sign-In (manual provider setup)

The app now includes a Google sign-in button. In Supabase Dashboard → Authentication → Sign In / Providers → Google, enable Google and enter the OAuth Client ID and Client Secret from your Google Cloud OAuth application. Add the Supabase callback URL shown on that provider page to the Google Cloud OAuth authorized redirect URIs. The GitHub Pages URL must also be in Supabase's allowed redirect URLs. This provider setup cannot be completed using the database connection alone.

## 6. Promote Your First Administrator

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

## 7. Role Permissions Matrix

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

## 8. Migrate Existing Local Browser Data

If you already uploaded photos in the original single-file website on your browser:
1. Open the updated site (your IndexedDB `fuerza-catorza` data is preserved automatically).
2. Connect Supabase and sign in as an **Admin**.
3. Open **Account → Migrate local data**.
4. Albums, photos, emblems, texts, and member profiles from your browser will be uploaded to Supabase. Existing local records stay untouched until you clear them.


## 9. Authentication troubleshooting (important)

The application now sends signup confirmation, resend, password-reset, and Google OAuth callbacks to the production website URL, regardless of whether the button was clicked from a local development server or the published website. This prevents email links from sending classmates to a localhost address. Add the following URLs under **Authentication → URL Configuration → Redirect URLs**:

- Production: `https://14fuerza.github.io/Fuerza-Catorza/`
- Production wildcard: `https://14fuerza.github.io/Fuerza-Catorza/**`
- Optional local-only testing: `http://localhost:3000/**` (not used for production email links)

Set the **Site URL** to the production URL above. If testing on another local port, add that exact port and wildcard too. Do not test the same email link repeatedly: confirmation tokens are single-use and older links may become invalid after a newer confirmation email is requested. Wait at least 10 seconds between resend attempts.

The account dialog provides **Resend confirmation email** after signup or when sign-in reports an unconfirmed email. It also provides **Forgot password?** on the Sign In tab. Check Inbox, Spam, and Promotions. The built-in Supabase mail sender is rate-limited and intended for development/testing; configure a trusted custom SMTP provider under **Project Settings → Authentication → SMTP Settings** before inviting the whole class.

### Google OAuth

The Google button requires a Google OAuth Client ID and Client Secret. Enable Google under **Authentication → Sign In / Providers → Google**, then add the Supabase callback URL shown on that page to the Google Cloud OAuth client's Authorized redirect URIs. Keep the website URL in Supabase Redirect URLs as listed above. Until the provider is enabled and credentials are saved, Google sign-in will return `provider is not enabled`.

### If an email confirmation link says invalid or expired

Request one new confirmation email, wait for it, and open the newest link only once. Make sure the browser lands on the same environment that requested it (GitHub Pages production or the exact localhost port). The app now uses a fixed production callback URL for signup, resend, password reset, and Google OAuth so the destination is predictable across devices.
