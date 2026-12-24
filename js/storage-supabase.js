/**
 * FUERZA CATORZA — Supabase Cloud Storage Adapter
 *
 * Implements shared collaborative persistence using:
 * - Supabase Auth (Email/Password + role profiles)
 * - Supabase PostgreSQL with Row Level Security (RLS)
 * - Supabase Storage (`archive-photos`, `archive-assets`)
 *
 * Loaded ONLY when valid public Supabase credentials (URL + anon/publishable key)
 * are configured. Never uses or accepts `service_role` keys.
 */

import { uid, extFromMime } from './utils.js';

export class SupabaseArchiveStore {
  constructor(config) {
    this.config = config;
    this.mode = 'cloud';
    this.client = null;
    this.session = null;
    this.profile = null;
    this.authListeners = new Set();
  }

  async init() {
    const mod = await import(this.config.SUPABASE_CDN_URL);
    if (!mod || typeof mod.createClient !== 'function') {
      throw new Error('Could not load the Supabase client library.');
    }
    this.client = mod.createClient(this.config.SUPABASE_URL, this.config.SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });

    const { data, error } = await this.client.auth.getSession();
    if (error) console.warn('Supabase session check:', error.message);
    this.session = data?.session || null;
    await this.#loadProfile();

    this.client.auth.onAuthStateChange(async (_event, session) => {
      this.session = session || null;
      await this.#loadProfile();
      for (const listener of this.authListeners) {
        try {
          listener(this.getAuthState());
        } catch (err) {
          console.error(err);
        }
      }
    });
  }

  onAuthChange(cb) {
    this.authListeners.add(cb);
    return () => this.authListeners.delete(cb);
  }

  getAuthState() {
    return {
      user: this.session?.user || null,
      profile: this.profile || null,
      role: this.profile?.role || (this.session?.user ? 'visitor' : 'visitor'),
    };
  }

  async #loadProfile() {
    const userId = this.session?.user?.id;
    if (!userId) {
      this.profile = null;
      return;
    }
    const { data, error } = await this.client
      .from('profiles')
      .select('id, email, display_name, role')
      .eq('id', userId)
      .maybeSingle();
    if (error) {
      console.warn('Could not fetch user profile:', error.message);
      this.profile = {
        id: userId,
        email: this.session.user.email || '',
        display_name: this.session.user.user_metadata?.display_name || this.session.user.email || 'Member',
        role: 'visitor',
      };
      return;
    }
    this.profile = data || {
      id: userId,
      email: this.session.user.email || '',
      display_name: this.session.user.email || 'Member',
      role: 'visitor',
    };
  }

  #publicUrl(bucket, path) {
    if (!path) return null;
    const { data } = this.client.storage.from(bucket).getPublicUrl(path);
    return data?.publicUrl || null;
  }

  #wrapError(error, fallback) {
    if (!error) return new Error(fallback);
    if (error.code === '23505') return new Error('Duplicate photo detected in this album.');
    if (error.code === '42501') return new Error('Permission denied. Your account role does not allow this action.');
    return new Error(error.message || fallback);
  }

  // ---- Authentication ----
  async signIn(email, password) {
    const { data, error } = await this.client.auth.signInWithPassword({ email, password });
    if (error) throw this.#wrapError(error, 'Sign-in failed.');
    this.session = data.session;
    await this.#loadProfile();
    return this.getAuthState();
  }

  async signInWithGoogle() {
    const { error } = await this.client.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: window.location.origin + window.location.pathname,
      },
    });
    if (error) throw this.#wrapError(error, 'Google sign-in failed.');
  }

  async signUp(email, password, displayName) {
    const redirectTo = window.location.origin + window.location.pathname;
    const { data, error } = await this.client.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: redirectTo,
        data: { display_name: displayName || email.split('@')[0] },
      },
    });
    if (error) throw this.#wrapError(error, 'Account creation failed.');
    this.session = data.session;
    await this.#loadProfile();
    return {
      ...this.getAuthState(),
      needsEmailConfirmation: !data.session && !data.user?.identities?.length === false,
      email: data.user?.email || email,
    };
  }

  async resendSignupConfirmation(email) {
    const redirectTo = window.location.origin + window.location.pathname;
    const { error } = await this.client.auth.resend({
      type: 'signup',
      email,
      options: { emailRedirectTo: redirectTo },
    });
    if (error) throw this.#wrapError(error, 'Could not resend confirmation email.');
    return true;
  }

  async requestPasswordReset(email) {
    const redirectTo = window.location.origin + window.location.pathname;
    const { error } = await this.client.auth.resetPasswordForEmail(email, {
      redirectTo,
    });
    if (error) throw this.#wrapError(error, 'Could not send password reset email.');
    return true;
  }

  async signOut() {
    const { error } = await this.client.auth.signOut();
    if (error) throw this.#wrapError(error, 'Sign-out failed.');
    this.session = null;
    this.profile = null;
  }

  async listProfiles() {
    const { data, error } = await this.client
      .from('profiles')
      .select('id, email, display_name, role, created_at')
      .order('created_at', { ascending: true });
    if (error) throw this.#wrapError(error, 'Could not load users.');
    return data || [];
  }

  async updateUserRole(userId, role) {
    const { error } = await this.client.from('profiles').update({ role }).eq('id', userId);
    if (error) throw this.#wrapError(error, 'Could not update role.');
  }

  // ---- Site Assets (logos, profile portrait) ----
  async getAsset(id) {
    const { data, error } = await this.client
      .from('site_assets')
      .select('id, storage_path')
      .eq('id', id)
      .maybeSingle();
    if (error) throw this.#wrapError(error, 'Could not load image asset.');
    if (!data?.storage_path) return null;
    return { id: data.id, source: this.#publicUrl(this.config.ASSET_BUCKET, data.storage_path), path: data.storage_path };
  }

  async saveAsset(id, blob, label = '') {
    const existing = await this.getAsset(id).catch(() => null);
    const ext = extFromMime(blob.type);
    const path = `slots/${id}/${Date.now()}.${ext}`;
    const { error: upErr } = await this.client.storage
      .from(this.config.ASSET_BUCKET)
      .upload(path, blob, { contentType: blob.type || 'image/webp', upsert: true, cacheControl: '31536000' });
    if (upErr) throw this.#wrapError(upErr, 'Asset upload failed.');

    const { error: dbErr } = await this.client.from('site_assets').upsert({
      id,
      storage_path: path,
      label,
      updated_by: this.session?.user?.id || null,
    });
    if (dbErr) throw this.#wrapError(dbErr, 'Could not save asset metadata.');

    if (existing?.path && existing.path !== path) {
      await this.client.storage.from(this.config.ASSET_BUCKET).remove([existing.path]).catch(() => {});
    }
  }

  async deleteAsset(id) {
    const existing = await this.getAsset(id).catch(() => null);
    const { error } = await this.client.from('site_assets').delete().eq('id', id);
    if (error) throw this.#wrapError(error, 'Could not delete asset.');
    if (existing?.path) {
      await this.client.storage.from(this.config.ASSET_BUCKET).remove([existing.path]).catch(() => {});
    }
  }

  // ---- Editable Texts ----
  async getText(id) {
    const { data, error } = await this.client
      .from('site_texts')
      .select('value')
      .eq('id', id)
      .maybeSingle();
    if (error) return null;
    return data?.value ?? null;
  }

  async saveText(id, value) {
    const { error } = await this.client.from('site_texts').upsert({
      id,
      value: String(value ?? ''),
      updated_by: this.session?.user?.id || null,
    });
    if (error) throw this.#wrapError(error, 'Could not save text.');
  }

  // ---- Albums ----
  #mapAlbum(row) {
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      category: row.category || '',
      desc: row.description || '',
      coverPath: row.cover_path || null,
      coverSource: this.#publicUrl(this.config.PHOTO_BUCKET, row.cover_path),
      isPublished: row.is_published !== false,
      sortOrder: row.sort_order ?? 0,
      created: row.created_at ? new Date(row.created_at).getTime() : 0,
      updated: row.updated_at ? new Date(row.updated_at).getTime() : 0,
    };
  }

  async listAlbums() {
    const { data, error } = await this.client
      .from('albums')
      .select('*')
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true });
    if (error) throw this.#wrapError(error, 'Could not load albums.');
    return (data || []).map((r) => this.#mapAlbum(r));
  }

  async getAlbum(id) {
    const { data, error } = await this.client.from('albums').select('*').eq('id', id).maybeSingle();
    if (error) throw this.#wrapError(error, 'Could not load album.');
    return this.#mapAlbum(data);
  }

  async createAlbum({ id, name, category = '', desc = '', isPublished = true }) {
    const payload = {
      id: id || uid(),
      name: name.trim(),
      category: category.trim(),
      description: desc.trim(),
      is_published: Boolean(isPublished),
      created_by: this.session?.user?.id || null,
    };
    const { data, error } = await this.client.from('albums').insert(payload).select('*').single();
    if (error) throw this.#wrapError(error, 'Could not create album.');
    return this.#mapAlbum(data);
  }

  async updateAlbum(id, patch) {
    const update = {};
    if (patch.name !== undefined) update.name = patch.name.trim();
    if (patch.category !== undefined) update.category = patch.category.trim();
    if (patch.desc !== undefined) update.description = patch.desc.trim();
    if (patch.isPublished !== undefined) update.is_published = Boolean(patch.isPublished);

    if (patch.cover instanceof Blob) {
      const ext = extFromMime(patch.cover.type);
      const coverPath = `covers/${id}/${Date.now()}.${ext}`;
      const { error: upErr } = await this.client.storage
        .from(this.config.PHOTO_BUCKET)
        .upload(coverPath, patch.cover, { contentType: patch.cover.type || 'image/webp', upsert: true, cacheControl: '31536000' });
      if (upErr) throw this.#wrapError(upErr, 'Cover upload failed.');
      update.cover_path = coverPath;
    } else if (typeof patch.coverPath === 'string' || patch.coverPath === null) {
      update.cover_path = patch.coverPath;
    }

    const { data, error } = await this.client.from('albums').update(update).eq('id', id).select('*').single();
    if (error) throw this.#wrapError(error, 'Could not update album.');
    return this.#mapAlbum(data);
  }

  async deleteAlbum(id) {
    const photos = await this.listPhotosByAlbum(id);
    const { error } = await this.client.from('albums').delete().eq('id', id);
    if (error) throw this.#wrapError(error, 'Could not delete album.');
    const paths = photos.flatMap((p) => [p.storagePath, p.thumbPath]).filter(Boolean);
    if (paths.length) {
      await this.client.storage.from(this.config.PHOTO_BUCKET).remove(paths).catch(() => {});
    }
  }

  // ---- Photos ----
  #mapPhoto(row) {
    if (!row) return null;
    return {
      id: row.id,
      albumId: row.album_id,
      name: row.original_name || 'photo',
      caption: row.caption || '',
      storagePath: row.storage_path,
      thumbPath: row.thumb_path,
      fullSource: this.#publicUrl(this.config.PHOTO_BUCKET, row.storage_path),
      thumbSource: this.#publicUrl(this.config.PHOTO_BUCKET, row.thumb_path),
      hash: row.file_hash || null,
      w: row.width || 0,
      h: row.height || 0,
      sizeBytes: row.size_bytes || 0,
      mimeType: row.mime_type || 'image/webp',
      added: row.created_at ? new Date(row.created_at).getTime() : 0,
      uploadedBy: row.uploaded_by || null,
      uploadedByName: row.uploaded_by_name || '',
    };
  }

  async listAllPhotos() {
    const { data, error } = await this.client
      .from('photos')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) throw this.#wrapError(error, 'Could not load photos.');
    return (data || []).map((r) => this.#mapPhoto(r));
  }

  async listPhotosByAlbum(albumId) {
    const { data, error } = await this.client
      .from('photos')
      .select('*')
      .eq('album_id', albumId)
      .order('created_at', { ascending: false });
    if (error) throw this.#wrapError(error, 'Could not load album photos.');
    return (data || []).map((r) => this.#mapPhoto(r));
  }

  async addPhoto({ id, albumId, name, caption = '', full, thumb, hash, w, h, sizeBytes, mimeType }) {
    const userId = this.session?.user?.id;
    if (!userId) throw new Error('Please sign in to upload photos.');
    const photoId = id || uid();
    const fullExt = extFromMime(mimeType || full.type);
    const thumbExt = extFromMime(thumb.type || 'image/webp');
    const prefix = `users/${userId}`;
    const fullPath = `${prefix}/${photoId}-original.${fullExt}`;
    const thumbPath = `${prefix}/${photoId}-thumb.${thumbExt}`;

    const upFull = await this.client.storage
      .from(this.config.PHOTO_BUCKET)
      .upload(fullPath, full, { contentType: mimeType || full.type || 'image/webp', upsert: true, cacheControl: '31536000' });
    if (upFull.error) throw this.#wrapError(upFull.error, 'Photo upload failed.');

    const upThumb = await this.client.storage
      .from(this.config.PHOTO_BUCKET)
      .upload(thumbPath, thumb, { contentType: thumb.type || 'image/webp', upsert: true, cacheControl: '31536000' });
    if (upThumb.error) {
      await this.client.storage.from(this.config.PHOTO_BUCKET).remove([fullPath]).catch(() => {});
      throw this.#wrapError(upThumb.error, 'Thumbnail upload failed.');
    }

    const { data, error } = await this.client
      .from('photos')
      .insert({
        id: photoId,
        album_id: albumId,
        original_name: name.slice(0, 255),
        caption: caption.trim().slice(0, 200),
        storage_path: fullPath,
        thumb_path: thumbPath,
        file_hash: hash || null,
        width: w || null,
        height: h || null,
        size_bytes: sizeBytes ?? full.size,
        mime_type: mimeType || full.type,
        is_published: true,
        uploaded_by: userId,
        uploaded_by_name: this.profile?.display_name || this.session.user.email || '',
      })
      .select('*')
      .single();

    if (error) {
      await this.client.storage.from(this.config.PHOTO_BUCKET).remove([fullPath, thumbPath]).catch(() => {});
      throw this.#wrapError(error, 'Could not save photo record.');
    }
    return this.#mapPhoto(data);
  }

  async updatePhoto(id, patch) {
    const update = {};
    if (patch.caption !== undefined) update.caption = patch.caption.trim().slice(0, 200);
    if (patch.albumId !== undefined) update.album_id = patch.albumId;
    const { data, error } = await this.client.from('photos').update(update).eq('id', id).select('*').single();
    if (error) throw this.#wrapError(error, 'Could not update photo.');
    return this.#mapPhoto(data);
  }

  async deletePhoto(id) {
    const { data: existing } = await this.client
      .from('photos')
      .select('storage_path, thumb_path')
      .eq('id', id)
      .maybeSingle();
    const { error } = await this.client.from('photos').delete().eq('id', id);
    if (error) throw this.#wrapError(error, 'Could not delete photo.');
    const paths = [existing?.storage_path, existing?.thumb_path].filter(Boolean);
    if (paths.length) {
      await this.client.storage.from(this.config.PHOTO_BUCKET).remove(paths).catch(() => {});
    }
  }

  async setPhotoAsCover(photoId, albumId) {
    const { data: photo, error } = await this.client
      .from('photos')
      .select('thumb_path, storage_path')
      .eq('id', photoId)
      .single();
    if (error || !photo) throw new Error('Photo not found.');
    await this.updateAlbum(albumId, { coverPath: photo.thumb_path || photo.storage_path });
  }

  // ---- Members (uses privacy-safe view for non-admins!) ----
  #mapMember(row) {
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      nick: row.nick || '',
      about: row.about || '',
      ig: row.ig || '',
      tel: row.phone || '',
      showContactPublic: Boolean(row.show_contact_public),
      photoPath: row.photo_path || null,
      photoSource: this.#publicUrl(this.config.ASSET_BUCKET, row.photo_path),
      userId: row.user_id || null,
    };
  }

  async listMembers() {
    const isAdmin = this.profile?.role === 'admin';
    const table = isAdmin ? 'members' : 'members_public';
    const { data, error } = await this.client.from(table).select('*').order('name', { ascending: true });
    if (error) throw this.#wrapError(error, 'Could not load members.');
    return (data || []).map((r) => this.#mapMember(r));
  }

  async getMember(id) {
    const isAdmin = this.profile?.role === 'admin';
    const table = isAdmin ? 'members' : 'members_public';
    const { data, error } = await this.client.from(table).select('*').eq('id', id).maybeSingle();
    if (error) throw this.#wrapError(error, 'Could not load member.');
    return this.#mapMember(data);
  }

  async saveMember(data) {
    const id = data.id || uid();
    const payload = {
      id,
      name: data.name.trim(),
      nick: (data.nick || '').trim(),
      about: (data.about || '').trim(),
      ig: (data.ig || '').trim(),
      phone: (data.tel || '').trim(),
      show_contact_public: Boolean(data.showContactPublic),
    };

    if (data.photo instanceof Blob) {
      const ext = extFromMime(data.photo.type);
      const path = `members/${id}/${Date.now()}.${ext}`;
      const { error: upErr } = await this.client.storage
        .from(this.config.ASSET_BUCKET)
        .upload(path, data.photo, { contentType: data.photo.type || 'image/webp', upsert: true, cacheControl: '31536000' });
      if (upErr) throw this.#wrapError(upErr, 'Member photo upload failed.');
      payload.photo_path = path;
    }

    const { data: saved, error } = await this.client.from('members').upsert(payload).select('*').single();
    if (error) throw this.#wrapError(error, 'Could not save member.');
    return this.#mapMember(saved);
  }

  async deleteMember(id) {
    const existing = await this.getMember(id).catch(() => null);
    const { error } = await this.client.from('members').delete().eq('id', id);
    if (error) throw this.#wrapError(error, 'Could not remove member.');
    if (existing?.photoPath) {
      await this.client.storage.from(this.config.ASSET_BUCKET).remove([existing.photoPath]).catch(() => {});
    }
  }

  // ---- Realtime archive updates ----
  subscribeToArchiveChanges(callback) {
    if (!this.client) return () => {};
    const channel = this.client
      .channel('fuerza-catorza-archive-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'albums' }, callback)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'photos' }, callback)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, callback)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'members' }, callback)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'site_assets' }, callback)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'site_texts' }, callback)
      .subscribe((status) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          console.warn('Archive Realtime channel status:', status);
        }
      });
    return () => { this.client?.removeChannel(channel); };
  }

  // ---- Export Cloud Metadata Snapshot (JSON backup) ----
  async exportRawBackup() {
    const [albums, photos, members, texts] = await Promise.all([
      this.listAlbums(),
      this.listAllPhotos(),
      this.listMembers(),
      this.client.from('site_texts').select('id, value').then((r) => r.data || []),
    ]);
    return {
      app: 'fuerza-catorza',
      mode: 'cloud-metadata',
      version: 2,
      exportedAt: new Date().toISOString(),
      albums,
      photos,
      members,
      texts,
      images: [],
      note: 'Cloud backups export metadata and public storage URLs. Image binaries are hosted safely in Supabase Storage.',
    };
  }

  // ---- One-Click Migration from Local IndexedDB -> Supabase ----
  async migrateFromLocal(localStore, onProgress = () => {}) {
    if (!this.session?.user) throw new Error('Sign in as an administrator before migrating local data.');
    const snap = await localStore.getRawSnapshotForMigration();
    const isAdmin = this.profile?.role === 'admin';
    const report = { albums: 0, photos: 0, members: 0, assets: 0, texts: 0, skipped: 0, errors: [] };

    if (isAdmin) {
      for (const a of snap.albums || []) {
        try {
          onProgress(`Migrating album: ${a.name}`);
          await this.client.from('albums').upsert({
            id: a.id,
            name: a.name,
            category: a.category || '',
            description: a.desc || '',
            is_published: a.isPublished !== false,
            created_by: this.session.user.id,
          });
          if (a.cover instanceof Blob) {
            await this.updateAlbum(a.id, { cover: a.cover });
          }
          report.albums++;
        } catch (err) {
          report.errors.push(`Album "${a.name}": ${err.message}`);
        }
      }

      for (const t of snap.texts || []) {
        if (t.id === '_seeded') continue;
        try {
          await this.saveText(t.id, t.value);
          report.texts++;
        } catch (err) {
          report.errors.push(`Text "${t.id}": ${err.message}`);
        }
      }

      for (const img of snap.images || []) {
        if (!(img.blob instanceof Blob)) continue;
        try {
          onProgress(`Migrating emblem/asset: ${img.id}`);
          await this.saveAsset(img.id, img.blob, img.id);
          report.assets++;
        } catch (err) {
          report.errors.push(`Asset "${img.id}": ${err.message}`);
        }
      }

      for (const m of snap.members || []) {
        try {
          onProgress(`Migrating member: ${m.name}`);
          await this.saveMember({
            id: m.id,
            name: m.name,
            nick: m.nick,
            about: m.about,
            ig: m.ig,
            tel: m.tel,
            showContactPublic: false,
            photo: m.photo instanceof Blob ? m.photo : undefined,
          });
          report.members++;
        } catch (err) {
          report.errors.push(`Member "${m.name}": ${err.message}`);
        }
      }
    }

    for (const p of snap.photos || []) {
      try {
        onProgress(`Uploading photo: ${p.name}`);
        await this.addPhoto({
          id: p.id,
          albumId: p.albumId,
          name: p.name,
          caption: p.caption || '',
          full: p.full || p.thumb,
          thumb: p.thumb || p.full,
          hash: p.hash || null,
          w: p.w || 0,
          h: p.h || 0,
          sizeBytes: p.sizeBytes || p.full?.size || 0,
          mimeType: p.mimeType || p.full?.type || 'image/webp',
        });
        report.photos++;
      } catch (err) {
        if (/duplicate/i.test(err.message)) {
          report.skipped++;
        } else {
          report.errors.push(`Photo "${p.name}": ${err.message}`);
        }
      }
    }

    return report;
  }
}
