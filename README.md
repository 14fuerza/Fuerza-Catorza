# Fuerza Catorza — Generation 14 Digital Archive

Official digital generation archive for **Thariq Bin Ziyad, Generation 14 (Fuerza Catorza)**.

- **Live Website:** https://14fuerza.github.io/Fuerza-Catorza/
- **Repository:** https://github.com/14fuerza/Fuerza-Catorza

---

## Project Structure

```text
Fuerza-Catorza/
├── index.html                    # Semantic HTML5 shell & accessible dialogs
├── css/styles.css                # Deep navy / slate / emerald / gold editorial design system
├── js/
│   ├── config.js                 # Public runtime config (rejects service_role keys!)
│   ├── utils.js                  # Safe DOM builder, stacked toasts, magic-byte validation, image pipeline
│   ├── ui-dialogs.js             # Accessible dialogs, backdrop dismiss, exit transitions
│   ├── storage-local.js          # Backward-compatible IndexedDB v3 adapter (preserves v2 data)
│   ├── storage-supabase.js       # Supabase Auth + DB + Storage adapter + migration tool
│   ├── storage.js                # Unified facade & RBAC helpers
│   └── app.js                    # Main application controller
├── supabase/
│   ├── schema.sql                # PostgreSQL schema, triggers, privacy view, & RLS policies
│   └── storage_policies.sql      # Storage buckets & owner-scoped object RLS policies
├── docs/
│   ├── AUDIT_REPORT.md           # Technical audit & prioritized bug list
│   └── SUPABASE_SETUP.md         # Step-by-step cloud collaboration setup guide
└── .nojekyll                     # Ensures clean static serving on GitHub Pages
```

## Latest Generation XIV Finish

- Removed the personal “Myself” page so the public-facing archive stays generation-focused.
- Added subtle floating, clickable photo frames in the hero, populated from archive photos when available and using restrained FC placeholders before the first upload.
- Refined the visual palette from gold accents to muted sea-glass teal, with enhanced archive/member cards, framed imagery, and section details.

- Continuous single-line **FUERZA CATORZA · SINCE 2024** marquee with reduced-motion support.
- Uploadable circular Generation 14 crest in the header, backed by the shared site asset store.
- Individual portrait frames and profile-photo upload for every member card.
- Cloud Mode refreshes shared photos, albums, member profiles, logos, and editable copy about every 20 seconds while the page is active; background tabs pause refresh to save requests.

## Key Improvements

1. **Professional Editorial Dark UI**
   - Deep navy (`#070d19`), dark slate surfaces (`#101a2e`), emerald green primary actions (`#047857`), subtle gold highlights (`#c9a961`), `Source Serif 4` + `Inter` typography.
   - Removed the floating white polaroid cards, moon, paper planes, and continuous canvas starfield animation loop.
   - Replaced with a refined **Editorial Featured Mosaic** in the Hero section and crisp, responsive archival cards.
2. **Complete Photo Album System**
   - Create, edit, rename, publish/unpublish (in Cloud Mode), and delete albums.
   - **Hero "Add photos" no longer silently assigns uploads to Class Memories** — users must explicitly select a destination album.
   - Multi-photo upload with lightweight previews, consistent 200-char captions, duplicate detection (SHA-256), progress bar, and per-file error resilience.
   - Desktop drag-and-drop onto the Archive hub dropzone, directly onto album cards, into the open album dialog, and into the upload queue dialog.
   - Full-screen viewer with previous/next buttons, keyboard shortcuts (`←`, `→`, `Space`, `F`, `Esc`), safe touch swipe, filmstrip, slideshow, download, fullscreen toggle, caption/move, set cover, and delete.
   - Search & filter albums by text, category, and sort order; filter photos by caption inside each album.
3. **Shared Collaboration Architecture (Supabase + Local Fallback)**
   - Role-based access control (`visitor`, `contributor`, `admin`) enforced by PostgreSQL **Row Level Security** and **Storage policies**.
   - Privacy-safe `members_public` view hides phone numbers from unauthenticated visitors unless explicitly opted in.
   - Clear separation between **Local Mode** (IndexedDB preview/fallback) and **Shared Cloud Mode** (Supabase).
   - Built-in **one-click migration** from local IndexedDB to Supabase.
   - Programmatic safeguard rejects `service_role` and `sb_secret_*` keys in browser config.
4. **Performance & Reliability**
   - Zero continuous `requestAnimationFrame` loops; respects `prefers-reduced-motion`.
   - Magic-byte file signature validation (JPEG/PNG/WebP), EXIF orientation preservation, WebP compression (full ≤1920px + thumb ≤480px), and leak-free `ImageBitmap` cleanup.
   - Backward-compatible IndexedDB v3 upgrade preserves existing local data from the original site.

---

## Deploying to GitHub Pages

This project is **build-free** (pure static HTML, CSS, and native ES Modules).

1. Ensure repository **Settings → Pages** is set to **Deploy from a branch**, `main` / `/ (root)`.
2. Push changes to `main`. GitHub Pages publishes the static frontend at `https://14fuerza.github.io/Fuerza-Catorza/`.
3. The Supabase project URL and public publishable key are already configured in `js/config.js`. Do not put a service-role or secret key in frontend code.
4. Configure email confirmation and Google OAuth as described in [`docs/SUPABASE_SETUP.md`](docs/SUPABASE_SETUP.md).

## Remaining Limitations

- **Google OAuth activation:** The Google sign-in flow is present in the UI, but the Google provider must be enabled with OAuth Client ID/Secret in Supabase Authentication settings, and the GitHub Pages callback URL must be allow-listed. Email/password remains available.

- **Supabase Cloud is configured:** the public project URL and publishable key are wired in `js/config.js`. Private secret/service-role keys are not used in the browser. Google OAuth still requires provider credentials and redirect configuration in the Supabase Dashboard.
- **Large local JSON backups:** Very large local archives (hundreds of MB of photos) can strain browser memory during JSON export because images are base64-encoded. Moving to Supabase Storage eliminates this limitation.
- **Image transcoding happens client-side:** On older/low-RAM mobile devices, decoding very large raw camera photos (>50 MP) simultaneously can be slow; uploading batches of 10–20 images is recommended.
- **Live cloud testing:** End-to-end Supabase Auth/RLS/Storage writes require your live Supabase project after running the SQL scripts.

## Documentation

- [Technical Audit Report & Bug List](docs/AUDIT_REPORT.md)
- [Supabase Setup & RLS Guide](docs/SUPABASE_SETUP.md)
- [Sharing, Collaborating & Adding Photos/Logos](docs/SHARING_AND_CONTRIBUTING.md)
