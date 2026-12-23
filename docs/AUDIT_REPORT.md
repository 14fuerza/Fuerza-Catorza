# Technical Audit Report — Fuerza Catorza

**Audited Source:** Original single-file `index.html` (commit `466fa58`, 505 lines, ~48.5 KB)  
**Audit Date:** 2026-12-23  
**Live URL:** https://14fuerza.github.io/Fuerza-Catorza/

---

## Executive Summary

The original Fuerza Catorza archive had a clean, lightweight vanilla JS foundation with working IndexedDB storage, album creation, and a lightbox viewer. However, it suffered from **architectural isolation** (per-browser IndexedDB with no shared backend), **several confirmed logic/UX/memory bugs**, a **continuous animation loop running even when paused**, and a **whimsical visual style** (floating white polaroid clouds, crescent moon, paper planes, canvas starfield) that clashed with the goal of a refined, collaborative digital archive.

This report separates **Confirmed Bugs** (directly verified in source code) from **Potential Risks & Architectural Limitations**.

---

## Prioritized Bug & Issue List

### Critical / High Priority

| ID | Category | Finding & Original Line Reference | Status |
|---|---|---|---|
| **BUG-01** | Upload UX | **Hero "Add photos" silently assigned all uploads to `class` (Class Memories).** Original `index.html:489` called `stage(f, 'class')`, and empty sky slots (`index.html:435`) also hardcoded `'class'`. Users clicking quickly accidentally saved unrelated photos into Class Memories. | **Confirmed & Fixed** — Hero & Archive Hub upload buttons now initialize `#uAlbum` to blank (`— Select destination album —`) and require explicit selection. |
| **ARCH-01** | Storage | **No shared collaborative storage.** IndexedDB (`index.html:265`) stores all photos, members, logos, and text strictly inside the visitor's own browser. Other devices cannot see any updates. | **Confirmed & Fixed** — Implemented dual-mode architecture with Supabase Auth, PostgreSQL RLS, and Storage (`supabase/schema.sql`, `supabase/storage_policies.sql`, `js/storage-supabase.js`), plus clearly labeled Local Mode fallback and one-click local-to-cloud migration. |
| **BUG-02** | Runtime / State | **Missing null guards on `show()`, `deleteAlbum()`, `renderAlbum()`, `#aCover`, `#pUpload`.** Deleting/missing an album or receiving `-1` from `findIndex` caused `TypeError: Cannot read properties of undefined` (`index.html:350, 355, 390`). Concurrent delete during cover/avatar upload (`index.html:364, 485`) could insert records missing primary key `id` (`DataError`). | **Confirmed & Fixed** — All lookups are guarded; stale album modals close cleanly with user feedback; missing records abort safely. |
| **BUG-03** | Memory Leak | **`ImageBitmap` leak on logo, album cover, and member photo uploads.** Only batch photo upload (`index.html:378`) called `bm?.close()`. Single-image slots (`index.html:309`), album cover (`index.html:364`), and profile upload (`index.html:485`) never released decoded bitmaps. | **Confirmed & Fixed** — Unified `processImage()` and `processPhotoPair()` release bitmaps inside `finally` blocks and zero canvas backing buffers. |
| **SEC-01** | Privacy | **No privacy controls on member phone numbers.** Phone numbers were stored and rendered openly with no visibility flag or role restriction. | **Confirmed & Fixed** — Supabase uses `public.members_public` view that masks `phone` server-side unless `show_contact_public = true`, owner, or admin. |

### Medium Priority

| ID | Category | Finding & Original Line Reference | Status |
|---|---|---|---|
| **BUG-04** | Performance | **Continuous `requestAnimationFrame` loop even when paused or reduced-motion enabled.** `index.html:452-455` scheduled `requestAnimationFrame(frame)` unconditionally at 60/120 fps even when `still === true` or dialogs were open. Clicking the empty sky (`index.html:445`) also forcibly overrode `prefers-reduced-motion`. | **Confirmed & Fixed** — Replaced continuous canvas animation loop with crisp CSS-only editorial design; zero JS animation loops remain. |
| **BUG-05** | Performance | **Upload staging modal loaded full raw image files (up to 20 MB each) into `<img>` previews.** `index.html:370` passed raw `File` objects to `URL.createObjectURL()`. Selecting 20 DSLR/phone photos spiked RAM significantly. | **Confirmed & Fixed** — `createPreviewBlob()` generates lightweight ≤180px thumbnails for the staging queue. |
| **BUG-06** | Consistency | **Caption length mismatch (200 vs 80 chars).** Staging input (`index.html:370`) allowed `maxLength: 200`, while `ask()` edit dialog (`index.html:296`) capped text inputs at `maxLength: 80`, silently truncating captions on edit. | **Confirmed & Fixed** — Unified `CAPTION_MAX_LENGTH = 200` across staging, edit dialog, and PostgreSQL `CHECK` constraint. |
| **BUG-07** | Drag & Drop | **Drag handlers did not check `dataTransfer.types` for `'Files'`.** Dragging text or images within the page triggered `.drag` highlight and errors (`index.html:323, 383`). | **Confirmed & Fixed** — `isFileDrag(e)` filters strictly for OS file drags. Added desktop dropzone in Archive hub and inside Upload staging modal. |
| **BUG-08** | Validation | **MIME-only file check & Instagram URL parsing gap.** `valid()` (`index.html:289`) trusted spoofable `file.type`. `handle()` (`index.html:470`) failed to strip `instagram.com/user` without `https://`, turning it into `instagram.com`. | **Confirmed & Fixed** — Added magic-byte signature detection (JPEG/PNG/WebP) in `detectImageMime()` and improved `normalizeInstagramHandle()`. |
| **BUG-09** | IndexedDB | **No `onblocked` handler or secondary indexes (`added`, `hash`).** If another tab held v1 open, `openDB()` (`index.html:265`) hung indefinitely without feedback. | **Confirmed & Fixed** — Upgraded safely to v3 with `onblocked` message, `added` and `hash` indexes, preserving all v2 records non-destructively. |
| **BUG-10** | Viewer Touch | **Swipe handler never reset `x0 = null` on `touchend`.** (`index.html:402-403`) Subsequent taps could reuse stale `x0`. | **Confirmed & Fixed** — Resets `touchStartX = null` on `touchend` and `touchcancel`, plus added `Space` (slideshow), `F` (fullscreen), download, and set-as-cover buttons. |
| **BUG-11** | Mobile UX | **`.strip` forced 4 columns on narrow phones.** (`index.html:121`) Produced tiny ~65px thumbnails on 320–360px screens. Scroll spy (`index.html:489`) also hardcoded `cur='class'` at bottom. | **Confirmed & Fixed** — Responsive 2-column mobile strip; dynamic scroll spy using last section ID; mobile drawer supports Escape & click-outside dismissal. |

### Low Priority & Accessibility

| ID | Category | Finding & Original Line Reference | Status |
|---|---|---|---|
| **A11Y-01** | ARIA | **`Object.assign` used `ariaLabel` property** instead of `setAttribute('aria-label', ...)` (`index.html:261, 336, 344, 357, 370, 392, 431`). | **Confirmed & Fixed** — `el()` explicitly applies `aria-*` and `ariaLabel` via `setAttribute()`. |
| **A11Y-02** | Landmarks | Missing skip link, proper `<meta name="description">`, Open Graph tags, and favicon. Leftover `<meta name="claude:search">` tag and `if (window.claude)` branch (`index.html:7, 413`). | **Confirmed & Fixed** — Removed prototype tags, added skip link (`tabindex="-1"` target), metadata, SVG monogram favicon, and stacked accessible toast container. |
| **A11Y-03** | External Links | `target="_blank"` used `rel="noopener"` (`index.html:477`) instead of `rel="noopener noreferrer"`. | **Confirmed & Fixed** |
| **RISK-01** | Backup Size | **Large JSON backups (potential OOM).** Base64-encoding hundreds of full-size photos into one `JSON.stringify()` string can hit browser memory limits on large local archives. | **Documented / Mitigated** — Backup now validates structure, warns about orphan references, shows summary counts before restore, and points users to Supabase Cloud Storage for large shared archives. |
| **RISK-02** | Visual Design | Floating white polaroid cards, crescent moon, paper planes, and animated stars gave a playful/kids appearance inconsistent with a formal generation archive. | **Confirmed & Fixed** — Redesigned with deep navy, dark slate surfaces, emerald actions, subtle gold accents, `Source Serif 4` + `Inter` typography, and an editorial featured photo mosaic. |

---

## Preserved Functionality

All original sections and data stores were retained without silent deletion:
- Home / Hero (School logo, Generation 14 emblem, title, editable lead, CTAs, live stats)
- Member directory (search, add, edit, upload avatar, Instagram, phone copy, remove)
- Myself (portrait slot, editable bio)
- Fuerza Catorza archive hub (create/edit/delete albums, search, category chips, sort, drag-and-drop)
- Arabic Camp, English Camp, Quran Camp, Dorm, Class section archives
- Full-screen album viewer (previous/next, filmstrip, slideshow, keyboard/swipe)
- Local backup download & restore (compatible with v1 and v2 backup JSON files)
- Existing IndexedDB database name (`fuerza-catorza`) upgraded non-destructively from v2 to v3
