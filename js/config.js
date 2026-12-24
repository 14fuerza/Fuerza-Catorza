/**
 * FUERZA CATORZA — Public Runtime Configuration
 *
 * SECURITY WARNING:
 * - Only put your Supabase Project URL and PUBLIC anon / publishable key here.
 * - NEVER place a `service_role` key, database password, or private API secret
 *   in frontend code. This file is served publicly on GitHub Pages.
 *
 * Leaving SUPABASE_URL and SUPABASE_ANON_KEY empty keeps the app in Local Mode
 * (browser IndexedDB preview/fallback), clearly labeled in the interface.
 * Administrators can also test a connection via the in-app "Cloud Setup" panel
 * before committing values here.
 */
export const DEFAULT_CONFIG = Object.freeze({
  appName: 'Fuerza Catorza',
  generationLabel: 'Thariq Bin Ziyad · Generation 14',
  // Example: 'https://your-project-ref.supabase.co'
  SUPABASE_URL: 'https://smjirzeofyregxlakqdc.supabase.co',
  // Example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...' (public anon/publishable key ONLY)
  SUPABASE_ANON_KEY: 'sb_publishable_-8buSHcAopxmL24YltTCQQ_B4ax7JbS',
  // Storage buckets (must match supabase/storage_policies.sql)
  PHOTO_BUCKET: 'archive-photos',
  ASSET_BUCKET: 'archive-assets',
  // Pinned ESM build of @supabase/supabase-js for GitHub Pages (build-free)
  SUPABASE_CDN_URL: 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm',
});

const STORAGE_OVERRIDE_KEY = 'fc_supabase_override_v1';

/**
 * Decode JWT payload safely to detect and reject dangerous `service_role` keys.
 */
export function inspectSupabaseKey(key) {
  const trimmed = String(key || '').trim();
  if (!trimmed) return { ok: false, reason: 'Key is empty.' };
  if (trimmed.startsWith('sb_secret_')) {
    return { ok: false, reason: 'Secret keys (sb_secret_*) must never be used in browser code.' };
  }
  const parts = trimmed.split('.');
  if (parts.length === 3) {
    try {
      const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const json = JSON.parse(atob(b64));
      if (json && json.role === 'service_role') {
        return {
          ok: false,
          reason: 'SECURITY BLOCK: This is a service_role key. Only use the public anon or publishable key in frontend code.',
        };
      }
      if (json && json.role && json.role !== 'anon') {
        return { ok: false, reason: `Unexpected JWT role "${json.role}". Use the public anon key.` };
      }
    } catch {
      // Non-standard key format; allow sb_publishable_ prefix or reject clearly invalid strings
    }
  } else if (!trimmed.startsWith('sb_publishable_')) {
    return { ok: false, reason: 'Key format does not look like a Supabase anon or publishable key.' };
  }
  return { ok: true };
}

export function validateSupabaseUrl(url) {
  const trimmed = String(url || '').trim().replace(/\/+$/, '');
  if (!trimmed) return { ok: false, reason: 'Project URL is empty.' };
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') {
      return { ok: false, reason: 'Project URL must use HTTPS.' };
    }
    return { ok: true, url: parsed.origin };
  } catch {
    return { ok: false, reason: 'Enter a valid Supabase URL (e.g. https://xxxx.supabase.co).' };
  }
}

export function loadOverrideConfig() {
  try {
    const raw = localStorage.getItem(STORAGE_OVERRIDE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.url || !parsed?.anonKey) return null;
    const urlCheck = validateSupabaseUrl(parsed.url);
    const keyCheck = inspectSupabaseKey(parsed.anonKey);
    if (!urlCheck.ok || !keyCheck.ok) return null;
    return { SUPABASE_URL: urlCheck.url, SUPABASE_ANON_KEY: parsed.anonKey.trim(), source: 'override' };
  } catch {
    return null;
  }
}

export function saveOverrideConfig(url, anonKey) {
  const urlCheck = validateSupabaseUrl(url);
  if (!urlCheck.ok) throw new Error(urlCheck.reason);
  const keyCheck = inspectSupabaseKey(anonKey);
  if (!keyCheck.ok) throw new Error(keyCheck.reason);
  localStorage.setItem(
    STORAGE_OVERRIDE_KEY,
    JSON.stringify({ url: urlCheck.url, anonKey: anonKey.trim(), savedAt: Date.now() })
  );
  return { SUPABASE_URL: urlCheck.url, SUPABASE_ANON_KEY: anonKey.trim(), source: 'override' };
}

export function clearOverrideConfig() {
  try {
    localStorage.removeItem(STORAGE_OVERRIDE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function getActiveConfig() {
  const defaultUrlOk = validateSupabaseUrl(DEFAULT_CONFIG.SUPABASE_URL);
  const defaultKeyOk = inspectSupabaseKey(DEFAULT_CONFIG.SUPABASE_ANON_KEY);
  if (defaultUrlOk.ok && defaultKeyOk.ok) {
    return {
      ...DEFAULT_CONFIG,
      SUPABASE_URL: defaultUrlOk.url,
      SUPABASE_ANON_KEY: DEFAULT_CONFIG.SUPABASE_ANON_KEY.trim(),
      source: 'config',
      isCloudConfigured: true,
    };
  }
  const override = loadOverrideConfig();
  if (override) {
    return {
      ...DEFAULT_CONFIG,
      ...override,
      isCloudConfigured: true,
    };
  }
  return {
    ...DEFAULT_CONFIG,
    source: 'local',
    isCloudConfigured: false,
  };
}
