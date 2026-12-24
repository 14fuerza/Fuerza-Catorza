/**
 * FUERZA CATORZA — Application Controller
 *
 * Modular, leak-free, role-aware digital archive supporting both
 * Supabase Cloud Storage (shared collaborative archive) and
 * clearly separated Local Mode (backward-compatible IndexedDB v3).
 */

import {
  $,
  $$,
  el,
  toast,
  reportError,
  guard,
  countLabel,
  formatBytes,
  getInitials,
  normalizeInstagramHandle,
  isFileDrag,
  validateImageFile,
  processImage,
  processPhotoPair,
  createPreviewBlob,
  hashFile,
  trackUrl,
  freeUrls,
  SEED_ALBUMS,
  CAPTION_MAX_LENGTH,
} from './utils.js';
import {
  initFormDialog,
  askForm,
  confirmAction,
  closeDialog,
  bindBackdropClose,
} from './ui-dialogs.js';
import {
  DEFAULT_CONFIG,
  inspectSupabaseKey,
  validateSupabaseUrl,
  saveOverrideConfig,
  clearOverrideConfig,
  loadOverrideConfig,
} from './config.js?v=20261224-access-choice-v1';
import { ArchiveService } from './storage.js?v=20261224-access-choice-v1';

const store = new ArchiveService();

/* ---------- Application State ---------- */
let albumsCache = [];
let allPhotosCache = [];
let membersCache = [];
let activeCategory = '';
let currentAlbumId = null;
let currentAlbumPhotos = [];
let viewerIndex = 0;
let slideshowTimer = null;
let currentMemberId = null;
let stagedItems = [];
let isSavingUpload = false;
let authMode = 'signin';
const ACCESS_INTENT_KEY = 'fc_signin_access_intent';

function selectedSignInAccess() {
  return document.querySelector('input[name="authAccess"]:checked')?.value || 'editor';
}

function roleMatchesRequestedAccess(role, access) {
  return access === 'editor' ? ['admin', 'editor'].includes(role) : role === 'visitor';
}

async function verifyRequestedAccess(authState, access) {
  const actualRole = authState?.role || 'visitor';
  if (roleMatchesRequestedAccess(actualRole, access)) return authState;
  await store.cloud.signOut();
  throw new Error(
    access === 'editor'
      ? 'Access denied: this Supabase account is Visitor. Ask an Admin to assign the Editor role, then sign in again.'
      : 'Access denied: this Supabase account is Editor/Admin. Choose Editor to continue.'
  );
}

/* ---------- Shared File Picker ---------- */
function openFilePicker({ multiple = false, onFiles }) {
  const picker = $('#picker');
  if (!picker) {
    toast('The photo picker is unavailable. Reload the page and try again.', 'error');
    return;
  }
  picker.value = '';
  picker.multiple = multiple;
  picker.onchange = () => {
    const files = [...(picker.files || [])];
    picker.value = '';
    if (files.length) guard(onFiles)(files);
  };
  picker.click();
}

/** Keep upload actions visible and explain sign-in/role requirements on click. */
function startPhotoUpload(preselectedAlbumId = null) {
  const status = store.getStatus();
  if (status.mode === 'cloud' && !status.user) {
    toast('Sign in first to add photos to the shared archive.', 'info');
    const dialog = $('#authDialog');
    renderAuthDialog();
    if (!dialog.open) dialog.showModal();
    return;
  }
  if (!store.canUploadPhotos()) {
    toast('Your account is Visitor (read-only). Ask an administrator to grant Editor access.', 'error', 6500);
    return;
  }
  openFilePicker({ multiple: true, onFiles: (files) => stageFiles(files, preselectedAlbumId) });
}

/* ---------- Navigation, Mobile Menu & Scroll Spy ---------- */
function initNavigation() {
  const menuBtn = $('#menuBtn');
  const menu = $('#menu');
  const viewSections = $$('main section[id]');
  const navLinks = $$('#menu a');
  const validViews = new Set(viewSections.map((section) => section.id));

  const setMenuOpen = (open) => {
    menu.classList.toggle('open', open);
    menuBtn.setAttribute('aria-expanded', String(open));
  };

  const showView = (id, { updateHistory = true, scroll = true } = {}) => {
    const targetId = validViews.has(id) ? id : 'home';
    for (const section of viewSections) {
      const active = section.id === targetId;
      section.classList.toggle('is-current-view', active);
      section.hidden = !active;
    }
    document.body.dataset.view = targetId;
    for (const link of navLinks) {
      const match = link.hash === `#${targetId}` ||
        (targetId === 'arabic' || targetId === 'english' || targetId === 'quran' || targetId === 'dorm' || targetId === 'class') && link.hash === '#explore';
      link.classList.toggle('active', match);
      if (match) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    if (updateHistory && window.location.hash !== `#${targetId}`) {
      window.history.pushState({ view: targetId }, '', `#${targetId}`);
    }
    if (scroll) window.scrollTo({ top: 0, behavior: 'smooth' });
    setMenuOpen(false);
  };

  menuBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    setMenuOpen(!menu.classList.contains('open'));
  });
  menu.addEventListener('click', (e) => {
    const link = e.target.closest('a[href^="#"]');
    if (link) {
      e.preventDefault();
      showView(link.hash.slice(1));
    }
  });
  document.addEventListener('click', (e) => {
    if (menu.classList.contains('open') && !menu.contains(e.target) && !menuBtn.contains(e.target)) setMenuOpen(false);
    const opener = e.target.closest('[data-open-section]');
    if (opener) showView(opener.dataset.openSection);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && menu.classList.contains('open')) {
      setMenuOpen(false);
      menuBtn.focus();
    }
  });
  window.addEventListener('popstate', () => showView(location.hash.slice(1) || 'home', { updateHistory: false, scroll: true }));
  window.addEventListener('hashchange', () => {
    const id = location.hash.slice(1);
    if (validViews.has(id) && document.body.dataset.view !== id) showView(id, { updateHistory: false, scroll: true });
  });

  for (const section of viewSections) {
    if (section.id === 'home' || section.id === 'explore') continue;
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'section-back';
    back.dataset.openSection = 'explore';
    back.innerHTML = '<span aria-hidden="true">←</span> Back to explore';
    section.prepend(back);
  }
  const initial = location.hash.slice(1);
  showView(validViews.has(initial) ? initial : 'home', { updateHistory: false, scroll: false });
}
/* ---------- Status UI & RBAC Sync ---------- */
function syncAuthAndModeUI() {
  const status = store.getStatus();
  const isCloud = status.mode === 'cloud';
  const role = status.role;
  const user = status.user;

  const accountBtn = $('#accountBtn');
  const accountLabel = $('#accountBtnLabel');
  accountBtn.dataset.mode = isCloud ? 'cloud' : 'local';

  if (!isCloud) {
    accountLabel.textContent = 'Local Mode';
    $('#statStorage').textContent = 'Local';
    $('#modeBanner').hidden = false;
    const extraErr = status.initError ? ` (Cloud fallback reason: ${status.initError.message})` : '';
    $('#modeBannerText').replaceChildren(
      el('span', { className: 'badge warning', textContent: 'Local Mode' }),
      document.createTextNode(
        ` Data is stored only in this browser. Connect Supabase for shared collaboration across devices.${extraErr}`
      )
    );
    $('#footerStorageStatus').textContent =
      'Local Mode: photos and text are saved only in this browser (IndexedDB). Other visitors cannot see them until Supabase is connected.';
    $('#exportBtn').textContent = 'Download backup';
    $('#importBtn').hidden = false;
    $('#bannerSetupBtn').hidden = false;
    $('#footerAuthBtn').textContent = 'Cloud status';
  } else {
    const roleLabel = role.charAt(0).toUpperCase() + role.slice(1);
    accountLabel.textContent = user ? `${status.profile?.display_name || user.email} · ${roleLabel}` : 'Sign In';
    $('#statStorage').textContent = 'Cloud';
    $('#footerStorageStatus').textContent =
      'Shared Cloud Mode (Supabase): album, photo, member, logo, and site-content changes refresh automatically about every 20 seconds while the page is active.';
    $('#exportBtn').textContent = 'Export metadata';
    $('#importBtn').hidden = true;
    $('#footerAuthBtn').textContent = user ? `Account (${roleLabel})` : 'Sign In';

    if (user) {
      $('#modeBanner').hidden = role === 'admin' || role === 'editor';
      $('#modeBannerText').replaceChildren(
        el('span', { className: 'badge emerald', textContent: 'Cloud Connected' }),
        document.createTextNode(
          role === 'visitor'
            ? ' Signed in as Visitor (read-only). Ask an administrator to grant Editor access.'
            : ''
        )
      );
      $('#bannerSetupBtn').hidden = role !== 'admin';
    } else {
      $('#modeBanner').hidden = false;
      $('#modeBannerText').replaceChildren(
        el('span', { className: 'badge emerald', textContent: 'Shared Archive' }),
        document.createTextNode(' Viewing the shared archive. New photos, albums, and member updates refresh automatically about every 20 seconds. Sign in to contribute.')
      );
      $('#bannerSetupBtn').hidden = true;
    }
  }

  // Toggle write controls cleanly based on permissions
  const canAlbums = store.canManageAlbums();
  const canUpload = store.canUploadPhotos();
  const canMembers = store.canManageMembers();

  // Keep upload entry points visible; actual permission is checked when clicked.
  $('#heroAdd').hidden = false;
  $('#hubUpload').hidden = false;
  // Keep the action visible; the handler explains access instead of silently hiding it.
  $('#newAlbum').hidden = false;
  $('#hubDropzone').hidden = !canUpload;
  $('#newMember').hidden = !canMembers;
  $('#brandLogoBtn').hidden = !store.canEditSiteContent();

  $('#aAdd').hidden = false;
  // Keep edit visible; server-side RLS and the handler still enforce Admin access.
  $('#aEdit').hidden = false;
  $('#aCover').hidden = !store.canSetCover();
  $('#aDelete').hidden = !canAlbums;
  $('#aDropHint').hidden = !canUpload;
}

/* ---------- Generation Crest ---------- */
async function renderBrandLogo() {
  const img = $('#brandLogoImage');
  const fallback = $('#brandLogoFallback');
  if (!img || !fallback) return;
  freeUrls('brand-logo');
  const rec = await store.getAsset('logo-gen');
  if (rec?.source) {
    img.src = trackUrl('brand-logo', rec.source);
    img.hidden = false;
    fallback.hidden = true;
  } else {
    img.removeAttribute('src');
    img.hidden = true;
    fallback.hidden = false;
  }
  $('#brandLogoBtn').hidden = !store.canEditSiteContent();
}

/* ---------- Image Slots (School Logo, Gen Emblem, Myself Portrait) ---------- */
async function renderSlot(container) {
  const id = container.dataset.slot;
  const label = container.dataset.label || 'Image';
  const rec = await store.getAsset(id);
  freeUrls(`slot-${id}`);

  const frame = el(
    'div',
    { className: `frame${rec ? '' : ' empty-frame'}` },
    rec
      ? el('img', { src: trackUrl(`slot-${id}`, rec.source), alt: label, decoding: 'async' })
      : el('span', { textContent: label })
  );

  const canEdit = store.canEditSiteContent();
  const actions = [];
  if (canEdit) {
    const uploadBtn = el('button', {
      type: 'button',
      textContent: rec ? 'Change' : 'Upload',
      ariaLabel: `${rec ? 'Change' : 'Upload'} ${label}`,
      onclick: () =>
        openFilePicker({
          multiple: false,
          onFiles: async ([file]) => {
            const check = await validateImageFile(file);
            if (!check.ok) return toast(check.reason, 'error');
            const isPhoto = container.classList.contains('photo');
            const processed = await processImage(file, {
              maxDimension: isPhoto ? 900 : 800,
              quality: 0.86,
              keepAlpha: !isPhoto,
            });
            await store.saveAsset(id, processed.blob, label);
            await renderSlot(container);
            toast(`${label} updated.`, 'success');
          },
        }),
    });
    actions.push(uploadBtn);

    if (rec) {
      const rmBtn = el('button', {
        type: 'button',
        className: 'danger',
        textContent: 'Remove',
        ariaLabel: `Remove ${label}`,
        onclick: guard(async () => {
          if (await confirmAction('Remove image?', `Remove "${label}" from the archive?`, 'Remove', true)) {
            await store.deleteAsset(id);
            await renderSlot(container);
            toast(`${label} removed.`);
          }
        }),
      });
      actions.push(rmBtn);
    }
  }

  container.replaceChildren(frame, actions.length ? el('div', { className: 'slot-actions' }, ...actions) : null);
  if (id === 'logo-gen') await renderBrandLogo();
}

async function renderAllSlots() {
  for (const s of $$('[data-slot]')) {
    await renderSlot(s);
  }
}

/* ---------- Editable Copy Blocks ---------- */
const defaultTexts = new Map();

async function initEditableTexts() {
  for (const p of $$('[data-text]')) {
    const id = p.dataset.text;
    if (!defaultTexts.has(id)) defaultTexts.set(id, p.textContent);
  }
  await renderEditableTexts();
}

async function renderEditableTexts() {
  const canEdit = store.canEditSiteContent();
  for (const p of $$('[data-text]')) {
    const id = p.dataset.text;
    const saved = await store.getText(id);
    p.textContent = saved !== null ? saved : defaultTexts.get(id) || '';

    const oldCtrl = p.parentElement?.querySelector(`[data-edit-for="${id}"]`);
    if (oldCtrl) oldCtrl.remove();

    if (canEdit) {
      const btn = el(
        'div',
        { dataset: { editFor: id }, style: 'margin-top:8px;' },
        el('button', {
          type: 'button',
          className: 'edit-link',
          textContent: 'Edit text',
          ariaLabel: `Edit text for ${id} section`,
          onclick: guard(async () => {
            const r = await askForm('Edit section text', {
              fields: [{ name: 'value', label: 'Text', value: p.textContent, multi: true, rows: 5, maxLength: 4000 }],
            });
            if (!r) return;
            await store.saveText(id, r.value);
            p.textContent = r.value;
            toast('Text saved.', 'success');
          }),
        })
      );
      p.after(btn);
    }
  }
}

/* ---------- Floating Memory Frames ---------- */
function renderFloatingMemoryFrames() {
  const root = $('#floatingMemories');
  if (!root) return;
  freeUrls('floating-memories');

  const candidates = allPhotosCache.filter((photo) => photo.thumbSource || photo.fullSource);
  const chosen = [];
  if (candidates.length) {
    const indexes = [0, Math.floor((candidates.length - 1) / 2), candidates.length - 1];
    for (const index of indexes) {
      const photo = candidates[index];
      if (photo && !chosen.some((item) => item.id === photo.id)) chosen.push(photo);
    }
  }

  const frameClasses = ['float-memory-frame frame-top', 'float-memory-frame frame-side', 'float-memory-frame frame-bottom'];
  const frames = chosen.map((photo, index) => {
    const album = albumsCache.find((item) => item.id === photo.albumId);
    return el(
      'button',
      {
        type: 'button',
        className: frameClasses[index],
        ariaLabel: `Open memory: ${photo.caption || photo.name || album?.name || 'Generation 14 photo'}`,
        onclick: guard(async () => {
          await openAlbum(photo.albumId);
          openViewer(photo.id);
        }),
      },
      el('span', { className: 'float-frame-mat' },
        el('img', {
          src: trackUrl('floating-memories', photo.thumbSource || photo.fullSource),
          alt: photo.caption || photo.name || 'Fuerza Catorza memory',
          loading: 'lazy',
          decoding: 'async',
        })
      ),
      el('span', { className: 'float-frame-caption' },
        el('strong', { textContent: photo.caption || album?.name || 'Generation XIV' }),
        el('small', { textContent: 'FUERZA CATORZA · 2024' })
      )
    );
  });

  // Preserve the layered photo-frame composition before the archive has any uploads.
  if (!frames.length) {
    frames.push(
      ...frameClasses.slice(0, 2).map((className, index) =>
        el('div', { className: `${className} is-placeholder`, 'aria-hidden': 'true' },
          el('span', { className: 'float-frame-mat placeholder-mat' },
            el('span', { className: 'placeholder-monogram', textContent: 'FC' }),
            el('span', { className: 'placeholder-number', textContent: '14' })
          ),
          el('span', { className: 'float-frame-caption' },
            el('strong', { textContent: index === 0 ? 'MEMORIES IN THE MAKING' : 'GENERATION XIV' }),
            el('small', { textContent: 'THARIQ BIN ZIYAD · SINCE 2024' })
          )
        )
      )
    );
  }
  root.replaceChildren(...frames);
}

/* ---------- Hero Editorial Mosaic ---------- */
function renderHeroMosaic() {
  renderFloatingMemoryFrames();
  const mosaic = $('#heroMosaic');
  freeUrls('mosaic');
  const picks = allPhotosCache.slice(0, 6);

  if (!picks.length) {
    mosaic.replaceChildren(
      el(
        'div',
        { className: 'mosaic-empty' },
        el('div', { className: 'mosaic-empty-title', textContent: 'Begin the Archive' }),
        el('p', {
          className: 'meta',
          style: 'max-width:34ch;',
          textContent: store.canUploadPhotos()
            ? 'Upload Generation 14 photographs to populate the featured gallery and camp collections.'
            : 'No published photographs have been added yet. Check back soon.',
        }),
        el('button', {
          type: 'button',
          className: 'primary',
          textContent: 'Upload first photos',
          onclick: () => startPhotoUpload(),
        })
      )
    );
    return;
  }

  const tiles = [];
  for (let i = 0; i < 6; i++) {
    const photo = picks[i];
    if (photo) {
      const album = albumsCache.find((a) => a.id === photo.albumId);
      tiles.push(
        el(
          'button',
          {
            type: 'button',
            className: 'mosaic-tile',
            ariaLabel: `View ${photo.caption || photo.name}${album ? ` in ${album.name}` : ''}`,
            onclick: guard(async () => {
              await openAlbum(photo.albumId);
              openViewer(photo.id);
            }),
          },
          el('img', {
            src: trackUrl('mosaic', photo.thumbSource || photo.fullSource),
            alt: photo.caption || photo.name,
            loading: i === 0 ? 'eager' : 'lazy',
            decoding: 'async',
          }),
          el('span', {
            className: 'mosaic-caption',
            textContent: photo.caption || album?.name || photo.name,
          })
        )
      );
    } else {
      tiles.push(el('div', { className: 'mosaic-tile', 'aria-hidden': 'true' }, el('div', { className: 'mosaic-placeholder', textContent: 'FC · 14' })));
    }
  }
  mosaic.replaceChildren(...tiles);
}

/* ---------- Drag-and-Drop Helpers ---------- */
function bindFileDropTarget(element, onDropFiles, canAccept = () => store.canUploadPhotos()) {
  element.addEventListener('dragover', (e) => {
    if (!canAccept() || !isFileDrag(e)) return;
    e.preventDefault();
    element.classList.add('drag-active');
  });
  element.addEventListener('dragleave', (e) => {
    if (!element.contains(e.relatedTarget)) {
      element.classList.remove('drag-active');
    }
  });
  element.addEventListener('drop', (e) => {
    element.classList.remove('drag-active');
    if (!canAccept() || !isFileDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    const files = [...(e.dataTransfer?.files || [])];
    if (files.length) guard(onDropFiles)(files);
  });
}

/* ---------- Albums Hub & Curated Sections ---------- */
async function loadAndRenderArchive() {
  const [albums, photos] = await Promise.all([store.listAlbums(), store.listAllPhotos()]);
  albumsCache = albums;
  allPhotosCache = photos;

  // Group photos by albumId for O(1) lookup
  const byAlbum = new Map();
  for (const p of photos) {
    if (!byAlbum.has(p.albumId)) byAlbum.set(p.albumId, []);
    byAlbum.get(p.albumId).push(p);
  }

  // Update Hero Stats
  $('#statPhotos').textContent = String(photos.length);
  $('#statAlbums').textContent = String(albums.length);

  renderHeroMosaic();
  renderAlbumHub(albums, byAlbum);
  renderSectionPreviews(albums, byAlbum);
}

function renderAlbumHub(albums, byAlbum) {
  freeUrls('cards');

  const categories = [...new Set(albums.map((a) => a.category).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  if (activeCategory && !categories.includes(activeCategory)) activeCategory = '';

  $('#chips').replaceChildren(
    ...['', ...categories].map((cat) =>
      el('button', {
        type: 'button',
        textContent: cat || 'All',
        'aria-pressed': String(activeCategory === cat),
        onclick: () => {
          activeCategory = cat;
          renderAlbumHub(albumsCache, groupPhotosByAlbum());
        },
      })
    )
  );

  const query = $('#q').value.trim().toLowerCase();
  const sortMode = $('#sort').value;

  const visible = albums.filter((a) => {
    if (activeCategory && a.category !== activeCategory) return false;
    if (!query) return true;
    return [a.name, a.desc, a.category].join(' ').toLowerCase().includes(query);
  });

  if (sortMode === 'name') visible.sort((a, b) => a.name.localeCompare(b.name));
  else if (sortMode === 'count') visible.sort((a, b) => (byAlbum.get(b.id)?.length || 0) - (byAlbum.get(a.id)?.length || 0));
  else if (sortMode === 'updated') visible.sort((a, b) => (b.updated || 0) - (a.updated || 0));

  const canManage = store.canManageAlbums();

  if (!visible.length) {
    $('#albums').replaceChildren(
      el('div', {
        className: 'empty',
        textContent: albums.length
          ? 'No albums match your current filter. Clear the search or select "All".'
          : 'No albums yet. Create your first album to start building the archive.',
      })
    );
    return;
  }

  const cards = visible.map((album) => {
    const photos = byAlbum.get(album.id) || [];
    const coverSrc = album.coverSource || photos[0]?.thumbSource || photos[0]?.fullSource || null;

    const card = el(
      'article',
      { className: 'album-card' },
      el(
        'button',
        {
          type: 'button',
          className: 'album-cover',
          ariaLabel: `Open album ${album.name}`,
          onclick: guard(() => openAlbum(album.id)),
        },
        coverSrc
          ? el('img', { src: trackUrl('cards', coverSrc), alt: '', loading: 'lazy', decoding: 'async' })
          : el('span', { textContent: 'No cover yet' }),
        el(
          'div',
          { className: 'album-cover-badges' },
          album.category ? el('span', { className: 'badge gold', textContent: album.category }) : null,
          !album.isPublished ? el('span', { className: 'badge warning', textContent: 'Draft' }) : null
        )
      ),
      el(
        'div',
        { className: 'album-body' },
        el('h3', { textContent: album.name }),
        el('p', { className: 'meta', textContent: countLabel(photos.length) }),
        album.desc ? el('p', { className: 'album-desc', textContent: album.desc }) : null,
        el(
          'div',
          { className: 'album-actions' },
          el('button', { type: 'button', className: 'sm primary', textContent: 'Open', onclick: guard(() => openAlbum(album.id)) }),
          canManage
            ? el('button', { type: 'button', className: 'sm', textContent: 'Edit', onclick: guard(() => editAlbum(album.id)) })
            : null,
          canManage
            ? el('button', { type: 'button', className: 'sm danger', textContent: 'Delete', onclick: guard(() => deleteAlbum(album.id)) })
            : null
        )
      )
    );

    bindFileDropTarget(card, (files) => stageFiles(files, album.id));
    return card;
  });

  $('#albums').replaceChildren(...cards);
}

function groupPhotosByAlbum() {
  const map = new Map();
  for (const p of allPhotosCache) {
    if (!map.has(p.albumId)) map.set(p.albumId, []);
    map.get(p.albumId).push(p);
  }
  return map;
}

function renderSectionPreviews(albums, byAlbum) {
  freeUrls('previews');
  const canUpload = store.canUploadPhotos();
  const canManage = store.canManageAlbums();

  for (const section of $$('section[data-album]')) {
    const id = section.dataset.album;
    const box = section.querySelector('.preview');
    const album = albums.find((a) => a.id === id);

    if (!album) {
      box.replaceChildren(
        el('div', { className: 'empty', textContent: 'This collection album has been removed.' }),
        canManage
          ? el('button', {
              type: 'button',
              className: 'sm',
              textContent: 'Recreate album',
              onclick: guard(async () => {
                const seed = SEED_ALBUMS.find((s) => s.id === id);
                if (!seed) return;
                await store.createAlbum({ id: seed.id, name: seed.name, category: seed.category, desc: seed.description });
                await refreshAll();
                toast(`${seed.name} recreated.`, 'success');
              }),
            })
          : null
      );
      continue;
    }

    const photos = byAlbum.get(id) || [];
    const strip = photos.length
      ? el(
          'div',
          { className: 'strip' },
          photos.slice(0, 6).map((p) =>
            el(
              'button',
              {
                type: 'button',
                className: 'thumb',
                ariaLabel: `View ${p.caption || p.name}`,
                onclick: guard(async () => {
                  await openAlbum(id);
                  openViewer(p.id);
                }),
              },
              el('img', {
                src: trackUrl('previews', p.thumbSource || p.fullSource),
                alt: p.caption || p.name,
                loading: 'lazy',
                decoding: 'async',
              })
            )
          )
        )
      : el('div', { className: 'empty', textContent: 'No photographs in this collection yet.' });

    const actions = el(
      'div',
      { className: 'row' },
      canUpload
        ? el('button', {
            type: 'button',
            className: 'primary',
            textContent: 'Add photos',
            onclick: () => openFilePicker({ multiple: true, onFiles: (files) => stageFiles(files, id) }),
          })
        : null,
      el('button', {
        type: 'button',
        textContent: `Open album (${photos.length})`,
        onclick: guard(() => openAlbum(id)),
      })
    );

    box.replaceChildren(strip, actions);
  }
}

/* ---------- Album CRUD ---------- */
function albumFormFields(album) {
  const fields = [
    { name: 'name', label: 'Album name', value: album?.name || '', required: true, maxLength: 100 },
    { name: 'category', label: 'Category', value: album?.category || '', maxLength: 50, placeholder: 'e.g. Camp, Class, Dorm, Moments' },
    { name: 'desc', label: 'Description', value: album?.desc || '', multi: true, rows: 3, maxLength: 2000 },
  ];
  if (store.isCloud()) {
    fields.push({
      name: 'isPublished',
      label: 'Published (visible to all visitors)',
      type: 'checkbox',
      value: album ? album.isPublished !== false : true,
    });
  }
  return fields;
}

async function createAlbum() {
  if (!store.canManageAlbums()) {
    const status = store.getStatus();
    toast(status.mode === 'cloud' && !status.user
      ? 'Sign in with the administrator account to create albums.'
      : 'Only an Admin can create albums in the shared archive.', 'error', 6500);
    return;
  }
  const r = await askForm('Create new album', { fields: albumFormFields(null), ok: 'Create album' });
  if (!r?.name) return;
  await store.createAlbum({
    name: r.name,
    category: r.category,
    desc: r.desc,
    isPublished: r.isPublished !== false,
  });
  await refreshAll();
  toast(`Album "${r.name}" created.`, 'success');
}

async function editAlbum(id) {
  if (!id) return toast('Open an album before editing it.', 'error');
  if (!store.canManageAlbums()) {
    const status = store.getStatus();
    toast(status.mode === 'cloud' && !status.user
      ? 'Sign in with the administrator account to edit albums.'
      : 'Only an Admin can edit albums in the shared archive.', 'error', 6500);
    return;
  }
  const album = await store.getAlbum(id);
  if (!album) return toast('Album not found.', 'error');
  const r = await askForm('Edit album', { fields: albumFormFields(album), ok: 'Save changes' });
  if (!r?.name) return;
  await store.updateAlbum(id, {
    name: r.name,
    category: r.category,
    desc: r.desc,
    ...(store.isCloud() ? { isPublished: r.isPublished } : {}),
  });
  await refreshAll();
  toast('Album updated.', 'success');
}

async function deleteAlbum(id) {
  const album = await store.getAlbum(id);
  if (!album) return toast('Album was already deleted.', 'error');
  const photos = await store.listPhotosByAlbum(id);
  const confirmed = await confirmAction(
    `Delete "${album.name}"?`,
    `This permanently deletes the album and ${countLabel(photos.length)}. This action cannot be undone.`,
    'Delete album',
    true
  );
  if (!confirmed) return;
  await store.deleteAlbum(id);
  if (currentAlbumId === id) {
    currentAlbumId = null;
    closeDialog($('#albumDialog'));
  }
  await refreshAll();
  toast(`Album "${album.name}" deleted.`);
}

/* ---------- Album Detail Dialog ---------- */
async function openAlbum(id) {
  const album = await store.getAlbum(id);
  if (!album) {
    toast('Album not found.', 'error');
    return;
  }
  currentAlbumId = id;
  $('#aSearch').value = '';
  await renderAlbumDialog();
  if (!$('#albumDialog').open) $('#albumDialog').showModal();
}

async function renderAlbumDialog() {
  if (!currentAlbumId) return;
  const album = await store.getAlbum(currentAlbumId);
  if (!album) {
    currentAlbumId = null;
    closeDialog($('#albumDialog'));
    toast('This album is no longer available.', 'error');
    return;
  }

  let photos = await store.listPhotosByAlbum(currentAlbumId);
  const search = $('#aSearch').value.trim().toLowerCase();
  const sortMode = $('#aSort').value;

  if (search) {
    photos = photos.filter((p) => `${p.caption} ${p.name}`.toLowerCase().includes(search));
  }
  if (sortMode === 'oldest') photos.sort((a, b) => a.added - b.added);
  else if (sortMode === 'name') photos.sort((a, b) => a.name.localeCompare(b.name));
  else photos.sort((a, b) => b.added - a.added);

  currentAlbumPhotos = photos;

  $('#aName').textContent = album.name;
  $('#aBadge').textContent = album.category;
  $('#aBadge').hidden = !album.category;
  $('#aStatusBadge').hidden = album.isPublished !== false;
  $('#aMeta').textContent = [countLabel(photos.length), album.desc].filter(Boolean).join(' · ');

  freeUrls('album');
  const grid = $('#photos');
  if (!photos.length) {
    grid.replaceChildren(
      el('div', {
        className: 'empty',
        textContent: search ? 'No photos match that caption filter.' : 'This album is empty. Add your first photographs to get started.',
      })
    );
    return;
  }

  const canSetCover = store.canSetCover();

  grid.replaceChildren(
    ...photos.map((p) => {
      const canEdit = store.canEditPhoto(p);
      const tileActions = [];
      if (canEdit) {
        tileActions.push(
          el('button', {
            type: 'button',
            textContent: 'Edit',
            ariaLabel: `Edit or move ${p.caption || p.name}`,
            onclick: guard(() => editPhoto(p)),
          })
        );
      }
      if (canSetCover) {
        tileActions.push(
          el('button', {
            type: 'button',
            textContent: 'Cover',
            ariaLabel: `Set ${p.caption || p.name} as album cover`,
            onclick: guard(async () => {
              await store.setPhotoAsCover(p.id, currentAlbumId);
              await refreshAll();
              toast('Album cover updated.', 'success');
            }),
          })
        );
      }
      if (canEdit) {
        tileActions.push(
          el('button', {
            type: 'button',
            className: 'danger',
            textContent: 'Del',
            ariaLabel: `Delete ${p.caption || p.name}`,
            onclick: guard(() => deletePhoto(p)),
          })
        );
      }

      return el(
        'article',
        { className: 'photo-tile' },
        el(
          'button',
          {
            type: 'button',
            className: 'thumb',
            ariaLabel: `View ${p.caption || p.name}`,
            onclick: () => openViewer(p.id),
          },
          el('img', {
            src: trackUrl('album', p.thumbSource || p.fullSource),
            alt: p.caption || p.name,
            loading: 'lazy',
            decoding: 'async',
          })
        ),
        el(
          'div',
          { className: 'photo-tile-body' },
          el('p', { className: 'photo-tile-caption', textContent: p.caption || p.name }),
          tileActions.length ? el('div', { className: 'photo-tile-actions' }, ...tileActions) : null
        )
      );
    })
  );
}

/* ---------- Upload & Staging Pipeline ---------- */
async function stageFiles(files, preselectedAlbumId = null, append = false) {
  if (!store.canUploadPhotos()) {
    const status = store.getStatus();
    toast(status.mode === 'cloud' && !status.user
      ? 'Sign in first to upload photos.'
      : 'Your account needs Editor or Admin access to upload photos.', 'error', 6000);
    return;
  }
  const albums = await store.listAlbums();
  if (!albums.length) {
    toast(store.canManageAlbums()
      ? 'Create an album first before uploading photos.'
      : 'There are no albums yet. Ask an administrator to create one before uploading.', 'error', 6000);
    return;
  }

  const validItems = [];
  let rejected = 0;
  for (const file of files) {
    const check = await validateImageFile(file);
    if (!check.ok) {
      rejected++;
      toast(check.reason, 'error', 5500);
      continue;
    }
    const previewBlob = await createPreviewBlob(file);
    validItems.push({ file, previewBlob, caption: '' });
  }

  if (!validItems.length) {
    if (rejected > 0 && !$('#uploadDialog').open) return;
    return;
  }

  if (append && $('#uploadDialog').open) {
    stagedItems = [...stagedItems, ...validItems];
  } else {
    stagedItems = validItems;
    const select = $('#uAlbum');
    // IMPORTANT: Never silently assign hero/hub uploads to Class Memories.
    const options = [
      el('option', { value: '', textContent: '— Select destination album —' }),
      ...albums.map((a) => el('option', { value: a.id, textContent: a.category ? `${a.name} (${a.category})` : a.name })),
    ];
    select.replaceChildren(...options);
    if (preselectedAlbumId && albums.some((a) => a.id === preselectedAlbumId)) {
      select.value = preselectedAlbumId;
    } else {
      select.value = '';
    }
  }

  $('#uError').hidden = true;
  $('#uProg').hidden = true;
  $('#uStatus').textContent = '';
  renderStagedItems();

  if (!$('#uploadDialog').open) {
    $('#uploadDialog').showModal();
  }
}

function renderStagedItems() {
  freeUrls('staged');
  $('#uCount').textContent = `${countLabel(stagedItems.length)} ready`;
  $('#uSave').disabled = stagedItems.length === 0 || isSavingUpload;

  $('#staged').replaceChildren(
    ...stagedItems.map((item) =>
      el(
        'div',
        { className: 'stage-item' },
        el('img', { src: trackUrl('staged', item.previewBlob), alt: item.file.name }),
        el(
          'div',
          { className: 'stage-meta' },
          el('span', { className: 'stage-filename', textContent: `${item.file.name} (${formatBytes(item.file.size)})` }),
          el('input', {
            type: 'text',
            value: item.caption,
            maxLength: CAPTION_MAX_LENGTH,
            placeholder: 'Caption (optional, max 200 chars)',
            ariaLabel: `Caption for ${item.file.name}`,
            oninput: (e) => {
              item.caption = e.target.value;
            },
          })
        ),
        el('button', {
          type: 'button',
          className: 'sm danger stage-remove',
          textContent: 'Remove',
          ariaLabel: `Remove ${item.file.name} from upload queue`,
          onclick: () => {
            stagedItems = stagedItems.filter((x) => x !== item);
            if (!stagedItems.length) closeDialog($('#uploadDialog'));
            else renderStagedItems();
          },
        })
      )
    )
  );
}

function lockUploadUI(locked) {
  isSavingUpload = locked;
  for (const node of $$('#uploadDialog button, #uploadDialog input, #uploadDialog select')) {
    node.disabled = locked;
  }
}

async function commitStagedUploads() {
  if (!store.canUploadPhotos()) {
    $('#uError').textContent = 'Your account no longer has permission to upload. Ask an administrator for Editor access.';
    $('#uError').hidden = false;
    return;
  }
  const albumId = $('#uAlbum').value;
  if (!albumId) {
    const err = $('#uError');
    err.textContent = 'Please select a destination album before saving.';
    err.hidden = false;
    $('#uAlbum').focus();
    return;
  }
  $('#uError').hidden = true;

  const progress = $('#uProg');
  const statusEl = $('#uStatus');
  const batch = [...stagedItems];

  lockUploadUI(true);
  progress.hidden = false;
  progress.max = batch.length;
  progress.value = 0;

  let saved = 0;
  let duplicates = 0;
  let failed = 0;
  const failureMessages = [];

  try {
    const existing = await store.listPhotosByAlbum(albumId);
    const seenHashes = new Set(existing.map((p) => p.hash).filter(Boolean));

    for (let i = 0; i < batch.length; i++) {
      const item = batch[i];
      statusEl.textContent = `Processing ${i + 1} of ${batch.length}: ${item.file.name}`;
      try {
        const hash = await hashFile(item.file);
        if (seenHashes.has(hash)) {
          duplicates++;
        } else {
          const processed = await processPhotoPair(item.file);
          await store.addPhoto({
            albumId,
            name: item.file.name,
            caption: item.caption.trim().slice(0, CAPTION_MAX_LENGTH),
            full: processed.full,
            thumb: processed.thumb,
            hash,
            w: processed.width,
            h: processed.height,
            sizeBytes: processed.sizeBytes,
            mimeType: processed.mimeType,
          });
          seenHashes.add(hash);
          saved++;
        }
        stagedItems = stagedItems.filter((x) => x !== item);
      } catch (err) {
        if (/duplicate/i.test(err?.message || '')) {
          duplicates++;
          stagedItems = stagedItems.filter((x) => x !== item);
        } else {
          failed++;
          failureMessages.push(item.file.name + ': ' + (err?.message || 'Upload failed.'));
          console.error('Upload item failed:', item.file.name, err);
        }
      }
      progress.value = i + 1;
    }

    await refreshAll();

    const parts = [`${countLabel(saved)} saved.`];
    if (duplicates) parts.push(`${duplicates} duplicate skipped.`);
    if (failed) parts.push(`${failed} failed.`);
    toast(parts.join(' '), failed && !saved ? 'error' : 'success', 5500);

    if (failed === 0) {
      closeDialog($('#uploadDialog'));
    } else {
      renderStagedItems();
      statusEl.textContent = [`${failed} photo(s) failed to save and remain in the queue.`, ...failureMessages.slice(0, 2)].join(' ');
    }
  } finally {
    lockUploadUI(false);
  }
}

/* ---------- Photo Edit / Move / Delete ---------- */
async function editPhoto(photo) {
  const albums = await store.listAlbums();
  const r = await askForm('Edit caption or move photo', {
    fields: [
      { name: 'caption', label: 'Caption', value: photo.caption || '', maxLength: CAPTION_MAX_LENGTH, placeholder: 'Add a short memory caption...' },
      { name: 'albumId', label: 'Album', value: photo.albumId, options: albums.map((a) => [a.id, a.name]) },
    ],
    ok: 'Save photo',
  });
  if (!r) return;
  await store.updatePhoto(photo.id, { caption: r.caption, albumId: r.albumId });
  const moved = r.albumId !== photo.albumId;
  await refreshAll();
  if ($('#viewerDialog').open) {
    if (moved) {
      closeDialog($('#viewerDialog'));
    } else {
      const idx = currentAlbumPhotos.findIndex((p) => p.id === photo.id);
      if (idx >= 0) {
        viewerIndex = idx;
        renderViewerSlide();
      } else {
        closeDialog($('#viewerDialog'));
      }
    }
  }
  toast(moved ? 'Photo moved to another album.' : 'Caption updated.', 'success');
}

async function deletePhoto(photo) {
  const confirmed = await confirmAction(
    'Delete this photo?',
    photo.caption || photo.name,
    'Delete photo',
    true
  );
  if (!confirmed) return;
  await store.deletePhoto(photo.id);
  await refreshAll();
  if ($('#viewerDialog').open) {
    if (!currentAlbumPhotos.length) {
      closeDialog($('#viewerDialog'));
    } else {
      viewerIndex = Math.min(viewerIndex, currentAlbumPhotos.length - 1);
      renderViewerSlide();
    }
  }
  toast('Photo deleted.');
}

/* ---------- Full-Screen Photo Viewer ---------- */
function openViewer(photoId) {
  if (!currentAlbumPhotos.length) return;
  const idx = currentAlbumPhotos.findIndex((p) => p.id === photoId);
  viewerIndex = idx >= 0 ? idx : 0;
  renderViewerSlide();
  if (!$('#viewerDialog').open) $('#viewerDialog').showModal();
}

function renderViewerSlide() {
  const photo = currentAlbumPhotos[viewerIndex];
  if (!photo) {
    closeDialog($('#viewerDialog'));
    return;
  }

  freeUrls('viewer');
  const img = $('#vImg');
  img.src = trackUrl('viewer', photo.fullSource || photo.thumbSource);
  img.alt = photo.caption || photo.name;

  $('#vCounter').textContent = `${viewerIndex + 1} / ${currentAlbumPhotos.length}`;
  $('#vCaption').textContent = photo.caption || 'No caption';

  const metaParts = [photo.name];
  if (photo.w && photo.h) metaParts.push(`${photo.w}×${photo.h}`);
  if (photo.sizeBytes) metaParts.push(formatBytes(photo.sizeBytes));
  if (photo.added) metaParts.push(new Date(photo.added).toLocaleDateString());
  if (photo.uploadedByName) metaParts.push(`by ${photo.uploadedByName}`);
  $('#vMeta').textContent = metaParts.join(' · ');

  const canEdit = store.canEditPhoto(photo);
  $('#vEdit').hidden = !canEdit;
  $('#vDelete').hidden = !canEdit;
  $('#vSetCover').hidden = !store.canSetCover();

  const multiple = currentAlbumPhotos.length > 1;
  $('#vPrev').disabled = !multiple;
  $('#vNext').disabled = !multiple;
  $('#vPlay').disabled = !multiple;

  freeUrls('film');
  const film = $('#film');
  film.replaceChildren(
    ...currentAlbumPhotos.map((p, i) => {
      const btn = el(
        'button',
        {
          type: 'button',
          ariaLabel: `View photo ${i + 1}`,
          onclick: () => {
            viewerIndex = i;
            renderViewerSlide();
          },
        },
        el('img', { src: trackUrl('film', p.thumbSource || p.fullSource), alt: '', decoding: 'sync' })
      );
      if (i === viewerIndex) btn.setAttribute('aria-current', 'true');
      return btn;
    })
  );
  film.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
}

function stepViewer(delta) {
  if (currentAlbumPhotos.length < 2) return;
  viewerIndex = (viewerIndex + delta + currentAlbumPhotos.length) % currentAlbumPhotos.length;
  renderViewerSlide();
}

function toggleSlideshow(force) {
  const start = force !== undefined ? force : !slideshowTimer;
  clearInterval(slideshowTimer);
  slideshowTimer = null;
  if (start && currentAlbumPhotos.length > 1) {
    slideshowTimer = setInterval(() => {
      if (!$('#formDialog').open) stepViewer(1);
    }, 3500);
  }
  const btn = $('#vPlay');
  btn.textContent = slideshowTimer ? 'Pause' : 'Slideshow';
  btn.setAttribute('aria-pressed', String(Boolean(slideshowTimer)));
}

/* ---------- Members Directory ---------- */
async function loadAndRenderMembers() {
  membersCache = await store.listMembers();
  $('#statMembers').textContent = String(membersCache.length);
  renderMembersGrid();
}

function renderMembersGrid() {
  freeUrls('members');
  const query = $('#mq').value.trim().toLowerCase();
  const visible = membersCache.filter((m) =>
    `${m.name} ${m.nick || ''} ${m.about || ''}`.toLowerCase().includes(query)
  );

  if (!visible.length) {
    $('#members').replaceChildren(
      el('div', {
        className: 'empty',
        textContent: membersCache.length ? 'No member matches that search.' : 'No members added yet.',
      })
    );
    return;
  }

  $('#members').replaceChildren(
    ...visible.map((m, index) =>
      el(
        'button',
        {
          type: 'button',
          className: 'member-card',
          onclick: guard(() => openMember(m.id)),
        },
        el('span', { className: 'member-index', textContent: `FC / ${String(index + 1).padStart(2, '0')}` }),
        el(
          'span',
          { className: 'avatar' },
          m.photoSource
            ? el('img', { src: trackUrl('members', m.photoSource), alt: '', loading: 'lazy', decoding: 'async' })
            : getInitials(m.name)
        ),
        el('span', { className: 'member-name', textContent: m.name }),
        m.nick ? el('span', { className: 'member-nick', textContent: m.nick }) : null
      )
    )
  );
}

async function openMember(id) {
  const m = await store.getMember(id);
  if (!m) return toast('Member not found.', 'error');
  currentMemberId = id;
  freeUrls('profile');

  $('#pPhoto').replaceChildren(
    m.photoSource
      ? el('img', { src: trackUrl('profile', m.photoSource), alt: `Portrait of ${m.name}` })
      : getInitials(m.name)
  );
  $('#pName').textContent = m.name;
  $('#pNick').textContent = m.nick || '';
  $('#pAbout').textContent = m.about || 'No bio added yet.';

  const ig = normalizeInstagramHandle(m.ig);
  $('#pIg').replaceChildren(
    ...(ig
      ? [
          el('span', { className: 'meta', textContent: 'Instagram:' }),
          el('a', { href: `https://instagram.com/${ig}`, target: '_blank', rel: 'noopener noreferrer', textContent: `@${ig}` }),
        ]
      : [])
  );

  $('#pTel').replaceChildren(
    ...(m.tel
      ? [
          el('span', { className: 'meta', textContent: `Phone: ${m.tel}` }),
          el('button', {
            type: 'button',
            className: 'sm',
            textContent: 'Copy',
            onclick: async () => {
              try {
                await navigator.clipboard.writeText(m.tel);
                toast('Phone number copied.', 'success');
              } catch {
                toast('Clipboard blocked. Please copy manually.', 'error');
              }
            },
          }),
        ]
      : [])
  );

  const privacyNote = $('#pPrivacyNote');
  if (store.isCloud() && !m.tel && !m.showContactPublic) {
    privacyNote.textContent = 'Phone numbers are hidden from public visitors for privacy.';
    privacyNote.hidden = false;
  } else {
    privacyNote.hidden = true;
  }

  const canManage = store.canManageMembers();
  $('#pUpload').hidden = !canManage;
  $('#pEdit').hidden = !canManage;
  $('#pDelete').hidden = !canManage;

  if (!$('#profileDialog').open) $('#profileDialog').showModal();
}

async function editMember(existing = null) {
  const fields = [
    { name: 'name', label: 'Full name', value: existing?.name || '', required: true, maxLength: 100 },
    { name: 'nick', label: 'Nickname or role', value: existing?.nick || '', maxLength: 100 },
    { name: 'about', label: 'Short bio', value: existing?.about || '', multi: true, rows: 3, maxLength: 2000 },
    { name: 'ig', label: 'Instagram handle (optional)', value: existing?.ig || '', maxLength: 80, placeholder: '@username or instagram.com/username' },
    { name: 'tel', label: 'Phone number (optional)', value: existing?.tel || '', type: 'tel', maxLength: 40 },
  ];
  if (store.isCloud()) {
    fields.push({
      name: 'showContactPublic',
      label: 'Display phone number publicly to visitors',
      type: 'checkbox',
      value: Boolean(existing?.showContactPublic),
      hint: 'Leave unchecked to keep phone numbers visible only to admins.',
    });
  }

  const r = await askForm(existing ? 'Edit member profile' : 'Add generation member', {
    msg: 'Only share contact details with the person’s consent.',
    fields,
    ok: existing ? 'Save profile' : 'Add member',
  });
  if (!r?.name) return;

  const saved = await store.saveMember({
    id: existing?.id,
    name: r.name,
    nick: r.nick,
    about: r.about,
    ig: normalizeInstagramHandle(r.ig),
    tel: r.tel,
    showContactPublic: Boolean(r.showContactPublic),
  });
  await loadAndRenderMembers();
  await openMember(saved.id);
  toast(existing ? 'Profile updated.' : 'Member added.', 'success');
}

/* ---------- Backup & Restore ---------- */
async function handleExportBackup() {
  const data = await store.exportBackup();
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const a = el('a', {
    href: URL.createObjectURL(blob),
    download: `fuerza-catorza-${store.isCloud() ? 'metadata-' : 'backup-'}${new Date().toISOString().slice(0, 10)}.json`,
  });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  toast(
    store.isCloud()
      ? 'Cloud metadata backup downloaded.'
      : 'Full backup downloaded (includes photos & profiles).',
    'success'
  );
}

async function handleRestoreBackup(file) {
  if (!file) return;
  let parsed;
  try {
    parsed = store.parseBackupJson(await file.text());
  } catch (err) {
    return toast(err.message || 'Invalid backup file.', 'error', 6000);
  }
  const s = parsed.summary;
  const orphanMsg = s.orphans ? ` (${s.orphans} orphaned photo(s) will be skipped.)` : '';
  const ok = await confirmAction(
    'Restore backup into Local Mode?',
    `Found ${s.albums} album(s), ${s.photos} photo(s), ${s.members} member(s), ${s.assets} asset(s), and ${s.texts} text block(s). Matching IDs will be replaced; other records stay intact.${orphanMsg}`,
    'Restore backup',
    false
  );
  if (!ok) return;
  await store.importParsedBackup(parsed.data, { replaceExisting: false });
  toast('Backup restored successfully.', 'success');
  await refreshAll();
  await renderAllSlots();
  await renderEditableTexts();
}

/* ---------- Authentication & Admin Panel ---------- */
function renderAuthDialog() {
  const status = store.getStatus();
  const isCloud = status.mode === 'cloud';
  const user = status.user;

  $('#authUnconfigured').hidden = isCloud;
  $('#authSignedOut').hidden = !isCloud || Boolean(user);
  $('#authSignedIn').hidden = !isCloud || !user;
  $('#authError').hidden = true;
  $('#authInfo').textContent = '';
  if (isCloud && !user) setAuthTab(authMode);

  if (isCloud && user) {
    const role = status.role || 'visitor';
    $('#authUserName').textContent = status.profile?.display_name || user.email || 'Member';
    $('#authUserEmail').textContent = user.email || '';
    const badge = $('#authRoleBadge');
    badge.textContent = role.charAt(0).toUpperCase() + role.slice(1);
    badge.className = `badge ${role === 'admin' ? 'gold' : role === 'editor' ? 'emerald' : ''}`;
    $('#authRoleDesc').textContent =
      role === 'admin'
        ? 'Full access: manage albums, photos, members, site emblems, text, and user roles.'
        : role === 'editor'
          ? 'Editor access: create and manage albums, photos, member information, and site content. User roles remain Admin-only.'
          : 'Visitor access: view published albums and photos. Contact an admin to request Editor access.';

    $('#authMigrateBtn').hidden = role !== 'admin';
    const adminPanel = $('#adminPanel');
    adminPanel.hidden = role !== 'admin';
    if (role === 'admin') {
      guard(loadAdminUsersList)();
    }
  }
}

async function loadAdminUsersList() {
  const listEl = $('#adminUserList');
  listEl.replaceChildren(el('p', { className: 'meta', textContent: 'Loading users...' }));
  const profiles = await store.cloud.listProfiles();
  if (!profiles.length) {
    listEl.replaceChildren(el('p', { className: 'meta', textContent: 'No registered users yet.' }));
    return;
  }
  const myId = store.getAuthState().user?.id;
  listEl.replaceChildren(
    ...profiles.map((p) => {
      const sel = el(
        'select',
        {
          ariaLabel: `Role for ${p.display_name || p.email}`,
          disabled: p.id === myId,
          onchange: guard(async () => {
            await store.cloud.updateUserRole(p.id, sel.value);
            toast(`Updated role for ${p.display_name || p.email} to ${sel.value}.`, 'success');
          }),
        },
        ['visitor', 'editor'].map((r) => el('option', { value: r, textContent: r.charAt(0).toUpperCase() + r.slice(1) }))
      );
      sel.value = p.role;
      return el(
        'div',
        { className: 'user-row' },
        el(
          'div',
          {},
          el('strong', { textContent: p.display_name || 'User' }),
          el('p', { className: 'meta', textContent: p.email || p.id })
        ),
        sel
      );
    })
  );
}

function setAuthTab(mode) {
  authMode = mode;
  const isSignUp = mode === 'signup';
  $('#tabSignIn').setAttribute('aria-selected', String(!isSignUp));
  $('#tabSignUp').setAttribute('aria-selected', String(isSignUp));
  $('#authNameField').hidden = !isSignUp;
  $('#authAccessField').hidden = isSignUp;
  $('#authPassword').setAttribute('autocomplete', isSignUp ? 'new-password' : 'current-password');
  $('#authSubmitBtn').textContent = isSignUp ? 'Create Account' : 'Sign In';
  $('#authError').hidden = true;
  $('#authInfo').textContent = '';
  $('#authResendBtn').hidden = true;
  $('#authResendBtn').disabled = false;
  $('#authResetBtn').hidden = isSignUp;
}

/* ---------- Cloud Setup Dialog ---------- */
function openSetupDialog() {
  const existing = loadOverrideConfig();
  $('#cfgUrl').value = existing?.SUPABASE_URL || DEFAULT_CONFIG.SUPABASE_URL || '';
  $('#cfgKey').value = existing?.SUPABASE_ANON_KEY || DEFAULT_CONFIG.SUPABASE_ANON_KEY || '';
  $('#setupError').hidden = true;
  $('#setupStatus').textContent = '';
  $('#setupClearBtn').hidden = !existing;
  if (!$('#setupDialog').open) $('#setupDialog').showModal();
}

async function testSupabaseConnection(url, key) {
  const urlCheck = validateSupabaseUrl(url);
  if (!urlCheck.ok) throw new Error(urlCheck.reason);
  const keyCheck = inspectSupabaseKey(key);
  if (!keyCheck.ok) throw new Error(keyCheck.reason);

  const res = await fetch(`${urlCheck.url}/rest/v1/albums?select=id&limit=1`, {
    headers: {
      apikey: key.trim(),
      Authorization: `Bearer ${key.trim()}`,
    },
  });
  if (!res.ok) {
    if (res.status === 404) {
      throw new Error('Connected to Supabase, but the "albums" table was not found. Run supabase/schema.sql first.');
    }
    throw new Error(`Supabase responded with HTTP ${res.status}. Verify your URL, anon key, and schema.`);
  }
  return true;
}

/* ---------- Refresh All Views ---------- */
async function refreshAll() {
  syncAuthAndModeUI();
  await Promise.all([loadAndRenderArchive(), loadAndRenderMembers()]);
  if ($('#albumDialog').open && currentAlbumId) {
    await renderAlbumDialog();
  }
}

/* ---------- Shared Archive Auto Refresh ---------- */
let sharedRefreshTimer = null;
let sharedRefreshBusy = false;

async function refreshSharedArchive() {
  if (!store.isCloud() || document.visibilityState !== 'visible' || sharedRefreshBusy) return;
  sharedRefreshBusy = true;
  try {
    await refreshAll();
    await renderAllSlots();
    await renderEditableTexts();
  } catch (err) {
    console.warn('Shared archive refresh skipped:', err);
  } finally {
    sharedRefreshBusy = false;
  }
}

function startSharedArchiveAutoRefresh() {
  if (sharedRefreshTimer) clearInterval(sharedRefreshTimer);
  if (!store.isCloud()) return;
  sharedRefreshTimer = setInterval(refreshSharedArchive, 20000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refreshSharedArchive();
  });
}

/* ---------- Event Binding ---------- */
function bindEvents() {
  // Global drag safety (never let browser replace page with dropped file)
  ['dragover', 'drop'].forEach((evt) => {
    window.addEventListener(evt, (e) => {
      if (isFileDrag(e)) e.preventDefault();
    });
  });

  // Generation crest uploader in the header (uses the shared logo-gen asset).
  $('#brandLogoBtn').addEventListener('click', () =>
    openFilePicker({
      multiple: false,
      onFiles: async ([file]) => {
        const check = await validateImageFile(file);
        if (!check.ok) return toast(check.reason, 'error');
        const processed = await processImage(file, { maxDimension: 1000, quality: 0.9, keepAlpha: true });
        await store.saveAsset('logo-gen', processed.blob, 'Generation 14 emblem');
        await renderBrandLogo();
        for (const slot of $$('[data-slot="logo-gen"]')) await renderSlot(slot);
        toast('Generation crest updated.', 'success');
      },
    })
  );

  // Hero & Archive Hub buttons
  $('#heroAdd').addEventListener('click', () => startPhotoUpload());
  $('#hubUpload').addEventListener('click', () => startPhotoUpload());
  $('#heroBrowse').addEventListener('click', () => { location.hash = '#explore'; });
  $('#heroSurprise').addEventListener(
    'click',
    guard(async () => {
      if (!allPhotosCache.length) return toast('Add some photos first.');
      const pick = allPhotosCache[Math.floor(Math.random() * allPhotosCache.length)];
      await openAlbum(pick.albumId);
      openViewer(pick.id);
    })
  );

  $('#newAlbum').addEventListener('click', guard(createAlbum));
  $('#q').addEventListener('input', () => renderAlbumHub(albumsCache, groupPhotosByAlbum()));
  $('#sort').addEventListener('change', () => renderAlbumHub(albumsCache, groupPhotosByAlbum()));
  bindFileDropTarget($('#hubDropzone'), (files) => stageFiles(files, null));

  // Members
  $('#newMember').addEventListener('click', guard(() => editMember(null)));
  $('#mq').addEventListener('input', renderMembersGrid);

  // Member profile dialog
  const profileDlg = $('#profileDialog');
  bindBackdropClose(profileDlg);
  $('#pClose').addEventListener('click', () => closeDialog(profileDlg));
  $('#pCloseX').addEventListener('click', () => closeDialog(profileDlg));
  $('#pEdit').addEventListener('click', guard(async () => editMember(await store.getMember(currentMemberId))));
  $('#pDelete').addEventListener(
    'click',
    guard(async () => {
      const m = await store.getMember(currentMemberId);
      if (!m) return;
      if (await confirmAction(`Remove ${m.name}?`, 'Their member profile will be permanently deleted.', 'Remove', true)) {
        await store.deleteMember(m.id);
        closeDialog(profileDlg);
        await loadAndRenderMembers();
        toast('Member removed.');
      }
    })
  );
  $('#pUpload').addEventListener('click', () =>
    openFilePicker({
      multiple: false,
      onFiles: async ([file]) => {
        if (!currentMemberId) return;
        const check = await validateImageFile(file);
        if (!check.ok) return toast(check.reason, 'error');
        const m = await store.getMember(currentMemberId);
        if (!m) return toast('Member no longer exists.', 'error');
        const processed = await processImage(file, { maxDimension: 600, quality: 0.85 });
        await store.saveMember({ ...m, photo: processed.blob });
        await loadAndRenderMembers();
        await openMember(m.id);
        toast('Profile photo updated.', 'success');
      },
    })
  );

  // Album dialog
  const albumDlg = $('#albumDialog');
  bindBackdropClose(albumDlg);
  $('#aClose').addEventListener('click', () => closeDialog(albumDlg));
  $('#aAdd').addEventListener('click', () => startPhotoUpload(currentAlbumId));
  $('#aEdit').addEventListener('click', guard(() => editAlbum(currentAlbumId)));
  $('#aDelete').addEventListener('click', guard(() => deleteAlbum(currentAlbumId)));
  $('#aSearch').addEventListener('input', guard(renderAlbumDialog));
  $('#aSort').addEventListener('change', guard(renderAlbumDialog));
  $('#aCover').addEventListener('click', () =>
    openFilePicker({
      multiple: false,
      onFiles: async ([file]) => {
        if (!currentAlbumId) return;
        const check = await validateImageFile(file);
        if (!check.ok) return toast(check.reason, 'error');
        const processed = await processImage(file, { maxDimension: 900, quality: 0.85 });
        await store.updateAlbum(currentAlbumId, { cover: processed.blob });
        await refreshAll();
        toast('Album cover updated.', 'success');
      },
    })
  );
  bindFileDropTarget(albumDlg, (files) => stageFiles(files, currentAlbumId));

  // Upload staging dialog
  const uploadDlg = $('#uploadDialog');
  bindBackdropClose(uploadDlg, () => !isSavingUpload);
  $('#uCancel').addEventListener('click', () => { if (!isSavingUpload) closeDialog(uploadDlg); });
  $('#uCloseX').addEventListener('click', () => { if (!isSavingUpload) closeDialog(uploadDlg); });
  $('#uAddMore').addEventListener('click', () => openFilePicker({ multiple: true, onFiles: (f) => stageFiles(f, null, true) }));
  $('#uSave').addEventListener('click', guard(commitStagedUploads));
  $('#uAlbum').addEventListener('change', () => { $('#uError').hidden = true; });
  bindFileDropTarget($('#uDropzone'), (files) => stageFiles(files, null, true));
  uploadDlg.addEventListener('close', () => {
    if (!uploadDlg.open) {
      stagedItems = [];
      freeUrls('staged');
      $('#staged').replaceChildren();
    }
  });

  // Full-screen photo viewer
  const viewerDlg = $('#viewerDialog');
  viewerDlg.addEventListener('cancel', (e) => {
    e.preventDefault();
    closeDialog(viewerDlg);
  });
  viewerDlg.addEventListener('close', () => {
    toggleSlideshow(false);
    if (document.fullscreenElement === viewerDlg) {
      document.exitFullscreen?.().catch(() => {});
    }
  });
  $('#vClose').addEventListener('click', () => closeDialog(viewerDlg));
  $('#vPrev').addEventListener('click', () => stepViewer(-1));
  $('#vNext').addEventListener('click', () => stepViewer(1));
  $('#vPlay').addEventListener('click', () => toggleSlideshow());
  $('#vEdit').addEventListener('click', guard(() => editPhoto(currentAlbumPhotos[viewerIndex])));
  $('#vDelete').addEventListener('click', guard(() => deletePhoto(currentAlbumPhotos[viewerIndex])));
  $('#vSetCover').addEventListener(
    'click',
    guard(async () => {
      const photo = currentAlbumPhotos[viewerIndex];
      if (!photo) return;
      await store.setPhotoAsCover(photo.id, photo.albumId);
      await refreshAll();
      toast('Album cover updated.', 'success');
    })
  );
  $('#vDownload').addEventListener(
    'click',
    guard(async () => {
      const photo = currentAlbumPhotos[viewerIndex];
      if (!photo) return;
      const src = photo.fullSource || photo.thumbSource;
      const href = src instanceof Blob ? URL.createObjectURL(src) : src;
      const a = el('a', { href, download: photo.name || 'fuerza-catorza-photo.webp', target: src instanceof Blob ? '' : '_blank', rel: 'noopener noreferrer' });
      a.click();
      if (src instanceof Blob) setTimeout(() => URL.revokeObjectURL(href), 5000);
    })
  );
  $('#vFullscreen').addEventListener('click', () => {
    if (!document.fullscreenElement) {
      viewerDlg.requestFullscreen?.().catch(() => toast('Fullscreen is not supported in this browser.'));
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  });

  viewerDlg.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') stepViewer(-1);
    else if (e.key === 'ArrowRight') stepViewer(1);
    else if (e.key === ' ') {
      e.preventDefault();
      toggleSlideshow();
    } else if (e.key === 'f' || e.key === 'F') {
      $('#vFullscreen').click();
    }
  });

  // Safe touch swipe (resets touchStartX cleanly on every touchend/touchcancel)
  let touchStartX = null;
  const stage = $('#viewerStage');
  stage.addEventListener('touchstart', (e) => {
    touchStartX = e.touches.length === 1 ? e.touches[0].clientX : null;
  }, { passive: true });
  stage.addEventListener('touchcancel', () => {
    touchStartX = null;
  }, { passive: true });
  stage.addEventListener('touchend', (e) => {
    if (touchStartX === null) return;
    const dx = e.changedTouches[0].clientX - touchStartX;
    touchStartX = null;
    if (Math.abs(dx) > 55) stepViewer(dx < 0 ? 1 : -1);
  }, { passive: true });

  // Backup & Restore
  $('#exportBtn').addEventListener('click', guard(handleExportBackup));
  $('#importBtn').addEventListener('click', () => {
    const picker = $('#backupPicker');
    picker.value = '';
    picker.onchange = () => {
      const file = picker.files?.[0];
      picker.value = '';
      if (file) guard(handleRestoreBackup)(file);
    };
    picker.click();
  });

  // Auth Dialog
  const authDlg = $('#authDialog');
  bindBackdropClose(authDlg);
  const openAuth = () => {
    renderAuthDialog();
    if (!authDlg.open) authDlg.showModal();
  };
  $('#accountBtn').addEventListener('click', openAuth);
  $('#footerAuthBtn').addEventListener('click', openAuth);
  $('#authCloseX').addEventListener('click', () => closeDialog(authDlg));
  $('#authCancelBtn').addEventListener('click', () => closeDialog(authDlg));
  $('#authDoneBtn').addEventListener('click', () => closeDialog(authDlg));
  $('#authOpenSetupBtn').addEventListener('click', () => {
    closeDialog(authDlg);
    openSetupDialog();
  });
  $('#tabSignIn').addEventListener('click', () => setAuthTab('signin'));
  $('#tabSignUp').addEventListener('click', () => setAuthTab('signup'));
  $('#togglePasswordBtn').addEventListener('click', () => {
    const input = $('#authPassword');
    const showing = input.type === 'text';
    input.type = showing ? 'password' : 'text';
    $('#togglePasswordBtn').textContent = showing ? 'Show' : 'Hide';
    $('#togglePasswordBtn').setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
  });

  $('#authForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('#authError');
    const infoEl = $('#authInfo');
    errEl.hidden = true;
    infoEl.textContent = '';

    const email = $('#authEmail').value.trim();
    const password = $('#authPassword').value;
    const displayName = $('#authDisplayName').value.trim();

    if (!email || !password) {
      errEl.textContent = 'Enter both your email and password.';
      errEl.hidden = false;
      return;
    }

    const submitBtn = $('#authSubmitBtn');
    submitBtn.disabled = true;
    try {
      if (authMode === 'signin') {
        sessionStorage.removeItem(ACCESS_INTENT_KEY);
        const access = selectedSignInAccess();
        const authState = await store.cloud.signIn(email, password);
        await verifyRequestedAccess(authState, access);
        toast(`Signed in successfully as ${access === 'editor' ? 'Editor' : 'Visitor'}.`, 'success');
        closeDialog(authDlg);
      } else {
        const res = await store.cloud.signUp(email, password, displayName);
        if (res.needsEmailConfirmation) {
          infoEl.textContent = 'Account created. Open the confirmation email sent to ' + (res.email || email) + '. If it does not arrive, use Resend confirmation email below. The confirmation link returns to this website.';
          $('#authResendBtn').hidden = false;
        } else {
          toast('Account created! You are signed in. An admin can promote you to Editor.', 'success', 5500);
          closeDialog(authDlg);
        }
      }
      await refreshAll();
      await renderAllSlots();
      await renderEditableTexts();
    } catch (err) {
      const message = err.message || 'Authentication failed.';
      errEl.textContent = message;
      errEl.hidden = false;
      if (/email not confirmed|email_not_confirmed/i.test(message)) {
        infoEl.textContent = 'Your email address has not been confirmed. Check your inbox or request a new confirmation email below.';
        $('#authResendBtn').hidden = false;
      }
    } finally {
      submitBtn.disabled = false;
    }
  });

  $('#authResetBtn')?.addEventListener('click', async () => {
    const errEl = $('#authError');
    const infoEl = $('#authInfo');
    const email = $('#authEmail').value.trim();
    errEl.hidden = true;
    if (!email) {
      errEl.textContent = 'Enter your account email first.';
      errEl.hidden = false;
      return;
    }
    const button = $('#authResetBtn');
    button.disabled = true;
    try {
      await store.cloud.requestPasswordReset(email);
      infoEl.textContent = 'If an account exists for this address, a password reset link has been sent. Check Inbox, Spam, and Promotions.';
      infoEl.hidden = false;
    } catch (err) {
      errEl.textContent = err.message || 'Could not send password reset email.';
      errEl.hidden = false;
    } finally {
      button.disabled = false;
    }
  });

  let resendCooldownUntil = 0;
  $('#authResendBtn')?.addEventListener('click', async () => {
    const errEl = $('#authError');
    const infoEl = $('#authInfo');
    const email = $('#authEmail').value.trim();
    errEl.hidden = true;
    if (!email) {
      errEl.textContent = 'Enter the same email address used to create the account.';
      errEl.hidden = false;
      return;
    }
    const button = $('#authResendBtn');
    if (Date.now() < resendCooldownUntil) {
      infoEl.textContent = 'Please wait a few seconds before requesting another confirmation email.';
      return;
    }
    button.disabled = true;
    resendCooldownUntil = Date.now() + 10000;
    try {
      await store.cloud.resendSignupConfirmation(email);
      infoEl.textContent = 'If an unconfirmed account exists for this address, a new confirmation email has been sent. Check Inbox, Spam, and Promotions.';
      infoEl.hidden = false;
    } catch (err) {
      errEl.textContent = err.message || 'Could not resend the confirmation email.';
      errEl.hidden = false;
    } finally {
      button.disabled = false;
    }
  });

  // Show the resend action when a user tries to sign in before confirming email.
  $('#authEmail').addEventListener('input', () => {
    $('#authResendBtn').hidden = true;
    $('#authResetBtn').hidden = authMode === 'signup';
    $('#authInfo').textContent = '';
  });

  $('#googleSignInBtn')?.addEventListener('click', async () => {
    const errEl = $('#authError');
    errEl.hidden = true;
    try {
      const button = $('#googleSignInBtn');
      button.disabled = true;
      const access = authMode === 'signup' ? 'visitor' : selectedSignInAccess();
      sessionStorage.setItem(ACCESS_INTENT_KEY, access);
      await store.cloud.signInWithGoogle();
      // Supabase redirects to Google; the session is restored on return.
    } catch (err) {
      sessionStorage.removeItem(ACCESS_INTENT_KEY);
      const message = err.message || 'Google sign-in failed.';
      errEl.textContent = /provider is not enabled/i.test(message)
        ? 'Google sign-in is not activated in Supabase yet. The project owner must enable Google and add the OAuth Client ID and Client Secret in Supabase Authentication → Providers → Google.'
        : message;
      errEl.hidden = false;
      $('#googleSignInBtn').disabled = false;
    }
  });

  $('#authSignOutBtn').addEventListener('click', async (event) => {
    event.preventDefault();
    const button = $('#authSignOutBtn');
    if (button.disabled) return;

    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    try {
      if (!store.isCloud() || !store.cloud) {
        throw new Error('Cloud authentication is unavailable. Please reload the page and try again.');
      }

      await store.cloud.signOut();

      if (store.getStatus().user) {
        throw new Error('Supabase did not clear the active session. Please try again.');
      }

      syncAuthAndModeUI();
      await closeDialog(authDlg);
      toast('Signed out successfully.', 'success');

      try {
        await refreshAll();
        await renderAllSlots();
        await renderEditableTexts();
      } catch (refreshError) {
        console.error('[Fuerza Catorza] Signed out, but a view could not refresh:', refreshError);
        reportError(refreshError, 'You are signed out, but some content could not refresh. Reload the page.');
      }
    } catch (err) {
      reportError(err, 'Sign out failed. Please try again.');
    } finally {
      button.disabled = false;
      button.removeAttribute('aria-busy');
    }
  });

  $('#authMigrateBtn').addEventListener(
    'click',
    guard(async () => {
      const ok = await confirmAction(
        'Migrate local browser data to Supabase?',
        'This uploads albums, photos, members, emblems, and text saved in this browser into the shared cloud archive. Existing local data stays untouched.',
        'Start migration',
        false
      );
      if (!ok) return;
      toast('Migration started. Keep this tab open...', 'info', 4000);
      const report = await store.migrateLocalToCloud((msg) => console.info('[migrate]', msg));
      const msg = `Migrated ${report.albums} albums, ${report.photos} photos, ${report.members} members, ${report.assets} assets.${report.skipped ? ` (${report.skipped} duplicates skipped)` : ''}${report.errors.length ? ` (${report.errors.length} error(s) — check console)` : ''}`;
      if (report.errors.length) console.warn('[migration errors]', report.errors);
      toast(msg, report.errors.length ? 'error' : 'success', 7000);
      await refreshAll();
      await renderAllSlots();
      await renderEditableTexts();
    })
  );

  // Setup Dialog
  const setupDlg = $('#setupDialog');
  bindBackdropClose(setupDlg);
  $('#bannerSetupBtn').addEventListener('click', openSetupDialog);
  $('#footerSetupBtn').addEventListener('click', openSetupDialog);
  $('#setupCloseX').addEventListener('click', () => closeDialog(setupDlg));

  $('#setupTestBtn').addEventListener('click', async () => {
    const errEl = $('#setupError');
    const stEl = $('#setupStatus');
    errEl.hidden = true;
    stEl.textContent = 'Testing connection...';
    try {
      await testSupabaseConnection($('#cfgUrl').value, $('#cfgKey').value);
      stEl.textContent = 'Connection verified! Ready to save and reload.';
      toast('Supabase connection successful.', 'success');
    } catch (err) {
      stEl.textContent = '';
      errEl.textContent = err.message;
      errEl.hidden = false;
    }
  });

  $('#setupForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('#setupError');
    const stEl = $('#setupStatus');
    errEl.hidden = true;
    stEl.textContent = '';
    try {
      const url = $('#cfgUrl').value;
      const key = $('#cfgKey').value;
      saveOverrideConfig(url, key);
      stEl.textContent = 'Saved! Reloading into Cloud Mode...';
      setTimeout(() => location.reload(), 450);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    }
  });

  $('#setupClearBtn').addEventListener('click', () => {
    clearOverrideConfig();
    toast('Switched back to Local Mode. Reloading...');
    setTimeout(() => location.reload(), 450);
  });
}

/* ---------- Bootstrap ---------- */
async function start() {
  initFormDialog();
  initNavigation();
  bindEvents();

  const status = await store.init();
  let accessReturnError = '';
  const pendingAccess = sessionStorage.getItem(ACCESS_INTENT_KEY);
  if (pendingAccess && status.user) {
    sessionStorage.removeItem(ACCESS_INTENT_KEY);
    try {
      await verifyRequestedAccess(status, pendingAccess);
    } catch (err) {
      accessReturnError = err.message || 'The selected access does not match this account role.';
    }
  }
  store.onAuthChange(async () => {
    await refreshAll();
    await renderAllSlots();
    await renderEditableTexts();
  });

  syncAuthAndModeUI();
  await renderBrandLogo();
  await initEditableTexts();
  await renderAllSlots();
  await loadAndRenderMembers();
  await loadAndRenderArchive();
  startSharedArchiveAutoRefresh();
  // Realtime handles normal updates; the 20-second refresh remains a recovery fallback.
  store.onArchiveChange(() => {
    if (document.visibilityState === 'visible') guard(refreshSharedArchive)();
  });

  if (status.initError) {
    reportError(status.initError, 'Storage initialization reported a warning.');
  }

  document.body.dataset.ready = '1';

  if (accessReturnError) {
    renderAuthDialog();
    const dialog = $('#authDialog');
    if (dialog && !dialog.open) dialog.showModal();
    $('#authError').textContent = accessReturnError;
    $('#authError').hidden = false;
  }

  // Shareable entry points: Guest browsing stays public/read-only; Admin is
  // only a shortcut to the existing sign-in flow and never grants a role.
  const requestedAccess = new URLSearchParams(window.location.search).get('access');
  if (requestedAccess === 'guest') {
    document.body.dataset.entryMode = 'guest';
    document.body.dataset.ready = '1';
  } else if (requestedAccess === 'admin') {
    document.body.dataset.entryMode = 'admin';
    const authDialog = $('#authDialog');
    renderAuthDialog();
    if (authDialog && !authDialog.open) authDialog.showModal();
    if (store.getStatus().mode !== 'cloud') {
      toast('Admin access requires the connected Cloud Mode and an existing Admin account.', 'error', 6500);
    } else if (!store.getStatus().user) {
      $('#authEmail')?.focus();
    } else if (store.getStatus().role !== 'admin') {
      toast('This account is not an Admin. Access remains restricted.', 'error', 6500);
    }
  }
}

start().catch((err) => {
  console.error('Fatal startup error:', err);
  document.querySelector('main')?.prepend(
    el('div', {
      className: 'empty',
      style: 'margin:24px auto;max-width:720px;',
      textContent: 'Unable to initialize archive storage in this browser context. Please open this site in a standard browser window.',
    })
  );
});
