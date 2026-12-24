/**
 * FUERZA CATORZA — Core Utilities & Image Processing Pipeline
 */

export const MAX_FILE_BYTES = 20 * 1024 * 1024; // 20 MB source limit
export const ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const ALLOWED_EXTENSIONS = /\.(jpe?g|png|webp)$/i;
export const CAPTION_MAX_LENGTH = 200;

export const SEED_ALBUMS = [
  { id: 'class',   name: 'Class Memories',  category: 'Class',   description: 'Everyday moments, lessons, and milestones in class.' },
  { id: 'arabic',  name: 'Arabic Camp',     category: 'Camp',    description: 'Stories, language immersion, and brotherhood from Arabic Camp.' },
  { id: 'english', name: 'English Camp',    category: 'Camp',    description: 'Speeches, teamwork, and highlights from English Camp.' },
  { id: 'quran',   name: 'Quran Camp',      category: 'Camp',    description: 'Reflection, recitation, and quiet growth from Quran Camp.' },
  { id: 'dorm',    name: 'Dorm Life',       category: 'Dorm',    description: 'Late-night talks, routines, and friendship inside the dorm.' },
  { id: 'special', name: 'Special Moments', category: 'Moments', description: 'Events, celebrations, and milestones of Generation 14.' },
];

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function uid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  }
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

/**
 * Create a DOM element safely. Handles aria-* attributes and dataset via DOM APIs
 * (avoids relying on non-standard IDL property reflection like el.ariaLabel).
 */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value == null || value === false) continue;
    if (key === 'className') {
      node.className = value;
    } else if (key === 'textContent') {
      node.textContent = value;
    } else if (key === 'dataset' && typeof value === 'object') {
      for (const [dk, dv] of Object.entries(value)) {
        if (dv != null) node.dataset[dk] = String(dv);
      }
    } else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key === 'ariaLabel') {
      node.setAttribute('aria-label', String(value));
    } else if (key.startsWith('aria-') || key === 'role' || key === 'for' || key === 'type' || key === 'loading' || key === 'decoding' || key === 'autocomplete' || key === 'rel' || key === 'target') {
      node.setAttribute(key, value === true ? '' : String(value));
    } else if (key === 'htmlFor') {
      node.setAttribute('for', String(value));
    } else if (key in node) {
      node[key] = value;
    } else {
      node.setAttribute(key, value === true ? '' : String(value));
    }
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

/**
 * Stacked accessible toast notifications (never overlaps inside a single fixed node).
 */
export function toast(message, variant = 'info', durationMs = 4200) {
  const openDialogs = $$('dialog[open]');
  const topDialog = openDialogs[openDialogs.length - 1];
  let stack;
  if (topDialog) {
    stack = topDialog.querySelector('.toast-stack');
    if (!stack) {
      stack = el('div', { className: 'toast-stack', 'aria-live': 'polite', 'aria-atomic': 'false' });
      topDialog.append(stack);
    }
  } else {
    stack = $('#toastStack');
  }
  if (!stack) return;
  const item = el('div', {
    className: `toast${variant === 'error' ? ' error' : variant === 'success' ? ' success' : ''}`,
    role: variant === 'error' ? 'alert' : 'status',
    textContent: message,
  });
  stack.append(item);
  // Keep stack compact
  while (stack.children.length > 3) {
    stack.firstElementChild.remove();
  }
  setTimeout(() => {
    item.remove();
  }, durationMs);
}

export function reportError(err, fallbackMsg = 'Something went wrong. Please try again.') {
  console.error('[Fuerza Catorza]', err);
  if (err && err.name === 'QuotaExceededError') {
    toast('Browser storage is full. Remove some photos or connect Supabase Cloud Storage.', 'error', 6500);
    return;
  }
  const msg = (err && typeof err.message === 'string' && err.message.trim())
    ? err.message
    : fallbackMsg;
  toast(msg, 'error', 6000);
}

export const guard = (fn) => (...args) =>
  Promise.resolve()
    .then(() => fn(...args))
    .catch((err) => reportError(err));

export function countLabel(n, singular = 'photo', plural = 'photos') {
  return `${n} ${n === 1 ? singular : plural}`;
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function getInitials(name) {
  return String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('') || '?';
}

/**
 * Normalize Instagram handles cleanly — handles @user, user,
 * instagram.com/user, and https://www.instagram.com/user/
 */
export function normalizeInstagramHandle(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';
  s = s.replace(/^https?:\/\/(www\.)?instagram\.com\//i, '');
  s = s.replace(/^(www\.)?instagram\.com\//i, '');
  s = s.replace(/^@+/, '');
  s = s.replace(/[/?#].*$/, '');
  s = s.trim();
  return /^[A-Za-z0-9._]{1,30}$/.test(s) ? s : '';
}

export function isFileDrag(event) {
  const types = event?.dataTransfer?.types;
  if (!types) return false;
  return [...types].includes('Files');
}

/**
 * Read magic bytes to verify file truly is JPEG, PNG, or WebP (prevents spoofed extensions).
 */
export async function detectImageMime(file) {
  try {
    const buf = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      return 'image/jpeg';
    }
    if (
      buf.length >= 8 &&
      buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
      buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
    ) {
      return 'image/png';
    }
    if (
      buf.length >= 12 &&
      buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
      buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
    ) {
      return 'image/webp';
    }
  } catch {
    return null;
  }
  return null;
}

export async function validateImageFile(file) {
  if (!file) return { ok: false, reason: 'Missing file.' };
  if (file.size === 0) return { ok: false, reason: `${file.name}: file is empty.` };
  if (file.size > MAX_FILE_BYTES) {
    return { ok: false, reason: `${file.name}: exceeds 20 MB limit (${formatBytes(file.size)}).` };
  }
  const typeOk = ALLOWED_MIME_TYPES.includes(file.type) || (!file.type && ALLOWED_EXTENSIONS.test(file.name));
  if (!typeOk) {
    return { ok: false, reason: `${file.name}: only JPG, PNG, and WEBP images are supported.` };
  }
  const detected = await detectImageMime(file);
  if (!detected) {
    return { ok: false, reason: `${file.name}: file contents are not a valid JPG, PNG, or WEBP image.` };
  }
  return { ok: true, mimeType: detected };
}

/**
 * Decode an image respecting EXIF orientation.
 * Always pair with bitmap.close() in a finally block to avoid GPU memory leaks.
 */
async function decodeBitmap(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      // Fallback via HTMLImageElement below
    }
  }
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Image could not be decoded.'));
    };
    img.src = objectUrl;
  });
}

function encodeCanvas(canvas, quality, keepAlpha) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (webpBlob) => {
        if (webpBlob && webpBlob.type === 'image/webp') {
          resolve(webpBlob);
          return;
        }
        if (keepAlpha) {
          canvas.toBlob((png) => (png ? resolve(png) : reject(new Error('Image encode failed.'))), 'image/png');
          return;
        }
        const ctx = canvas.getContext('2d');
        ctx.save();
        ctx.globalCompositeOperation = 'destination-over';
        ctx.fillStyle = '#070d19';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.restore();
        canvas.toBlob(
          (jpg) => (jpg ? resolve(jpg) : reject(new Error('Image encode failed.'))),
          'image/jpeg',
          quality
        );
      },
      'image/webp',
      quality
    );
  });
}

/**
 * Resize and encode a single image source into an optimized WebP (or PNG/JPEG fallback).
 * Returns { blob, width, height, size, mimeType }.
 */
export async function processImage(file, { maxDimension = 1800, quality = 0.84, keepAlpha = false } = {}) {
  const source = await decodeBitmap(file);
  try {
    const srcW = source.naturalWidth || source.width;
    const srcH = source.naturalHeight || source.height;
    if (!srcW || !srcH) throw new Error('Invalid image dimensions.');
    const scale = Math.min(1, maxDimension / Math.max(srcW, srcH));
    const width = Math.max(1, Math.round(srcW * scale));
    const height = Math.max(1, Math.round(srcH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas context unavailable.');
    ctx.drawImage(source, 0, 0, width, height);
    const blob = await encodeCanvas(canvas, quality, keepAlpha);
    // Help release backing buffer promptly
    canvas.width = 0;
    canvas.height = 0;
    return {
      blob,
      width,
      height,
      size: blob.size,
      mimeType: blob.type || (keepAlpha ? 'image/png' : 'image/webp'),
    };
  } finally {
    if (typeof source.close === 'function') source.close();
  }
}

/**
 * Produce both full-size archive image and lightweight thumbnail in one decode pass.
 */
export async function processPhotoPair(file) {
  const source = await decodeBitmap(file);
  try {
    const srcW = source.naturalWidth || source.width;
    const srcH = source.naturalHeight || source.height;
    if (!srcW || !srcH) throw new Error('Invalid image dimensions.');

    const render = async (maxDim, quality) => {
      const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
      const width = Math.max(1, Math.round(srcW * scale));
      const height = Math.max(1, Math.round(srcH * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(source, 0, 0, width, height);
      const blob = await encodeCanvas(canvas, quality, false);
      canvas.width = 0;
      canvas.height = 0;
      return { blob, width, height };
    };

    // Preserve the exact uploaded original in Supabase Storage.
    // Only the separate preview/thumbnail is resized and encoded for fast browsing.
    const thumb = await render(480, 0.78);
    return {
      full: file,
      thumb: thumb.blob,
      width: srcW,
      height: srcH,
      sizeBytes: file.size,
      mimeType: file.type || 'image/jpeg',
    };
  } finally {
    if (typeof source.close === 'function') source.close();
  }
}

/**
 * Create a lightweight preview data URL or blob URL for the upload review modal
 * so selecting 20 high-res photos does not decode 400 MB straight into the DOM.
 */
export async function createPreviewBlob(file) {
  try {
    const out = await processImage(file, { maxDimension: 180, quality: 0.7, keepAlpha: false });
    return out.blob;
  } catch {
    return file;
  }
}

export async function hashFile(file) {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    try {
      const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
      return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    } catch {
      // fall through
    }
  }
  return `${file.name}|${file.size}|${file.lastModified}`;
}

export function extFromMime(mime) {
  if (mime === 'image/webp') return 'webp';
  if (mime === 'image/png') return 'png';
  return 'jpg';
}

/**
 * Object URL lifecycle registry grouped by view name to avoid leaking blob URLs.
 */
const urlGroups = new Map();

export function trackUrl(group, blobOrUrl) {
  if (!blobOrUrl) return '';
  if (typeof blobOrUrl === 'string') return blobOrUrl;
  const u = URL.createObjectURL(blobOrUrl);
  if (!urlGroups.has(group)) urlGroups.set(group, []);
  urlGroups.get(group).push(u);
  return u;
}

export function freeUrls(group) {
  const list = urlGroups.get(group);
  if (!list) return;
  for (const u of list) {
    try {
      URL.revokeObjectURL(u);
    } catch {
      // ignore
    }
  }
  urlGroups.set(group, []);
}

export function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error('Failed to read file.'));
    reader.readAsDataURL(blob);
  });
}

export function dataUrlToBlob(dataUrl) {
  if (typeof dataUrl !== 'string') throw new Error('Invalid image encoding.');
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match) throw new Error('Unsupported or corrupted image data.');
  const bin = atob(match[2]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new Blob([bytes], { type: match[1] });
}
