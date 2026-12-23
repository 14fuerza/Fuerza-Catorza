/**
 * FUERZA CATORZA — Local Storage Adapter (IndexedDB v3)
 *
 * Fully backward-compatible with the original single-file v2 database
 * (`fuerza-catorza`), preserving existing albums, photos, logos, texts, and members.
 * Safely upgrades schema to v3 with `added` and `hash` indexes and handles `onblocked`.
 */

import { SEED_ALBUMS, uid, blobToDataUrl, dataUrlToBlob } from './utils.js';

const DB_NAME = 'fuerza-catorza';
const DB_VERSION = 3;
const BLOB_FIELDS = {
  albums: ['cover'],
  photos: ['full', 'thumb'],
  images: ['blob'],
  texts: [],
  members: ['photo'],
};

export class LocalArchiveStore {
  constructor() {
    this.db = null;
    this.mode = 'local';
  }

  async init() {
    this.db = await this.#openDB();
    await this.#seedIfNeeded();
  }

  #openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);

      req.onupgradeneeded = () => {
        const db = req.result;
        const tx = req.transaction;
        const has = (name) => db.objectStoreNames.contains(name);

        if (!has('photos')) {
          const photos = db.createObjectStore('photos', { keyPath: 'id' });
          photos.createIndex('album', 'albumId');
          photos.createIndex('added', 'added');
          photos.createIndex('hash', 'hash');
        } else {
          const photos = tx.objectStore('photos');
          if (!photos.indexNames.contains('album')) photos.createIndex('album', 'albumId');
          if (!photos.indexNames.contains('added')) photos.createIndex('added', 'added');
          if (!photos.indexNames.contains('hash')) photos.createIndex('hash', 'hash');
        }

        for (const name of ['albums', 'images', 'texts', 'members']) {
          if (!has(name)) db.createObjectStore(name, { keyPath: 'id' });
        }
      };

      req.onblocked = () => {
        reject(new Error('Database upgrade blocked by another open tab. Please close other tabs of this site and reload.'));
      };

      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
        };
        resolve(db);
      };

      req.onerror = () => reject(req.error || new Error('Could not open browser storage (IndexedDB).'));
    });
  }

  #run(storeName, mode, fn) {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(storeName, mode);
      const req = fn(tx.objectStore(storeName));
      let result;
      if (req) {
        req.onsuccess = () => {
          result = req.result;
        };
      }
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error || new Error('Storage transaction aborted.'));
      tx.onerror = () => reject(tx.error || new Error('Storage transaction failed.'));
    });
  }

  async #seedIfNeeded() {
    const seeded = await this.#run('texts', 'readonly', (s) => s.get('_seeded'));
    if (seeded) return;
    await new Promise((resolve, reject) => {
      const tx = this.db.transaction(['albums', 'texts'], 'readwrite');
      const albumStore = tx.objectStore('albums');
      const textStore = tx.objectStore('texts');
      SEED_ALBUMS.forEach((item, index) => {
        albumStore.put({
          id: item.id,
          name: item.name,
          category: item.category,
          desc: item.description,
          isPublished: true,
          created: Date.now() - (SEED_ALBUMS.length - index) * 1000,
          updated: Date.now(),
        });
      });
      textStore.put({ id: '_seeded', value: '1' });
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  // ---- Site Assets (logos, profile portrait) ----
  async getAsset(id) {
    const rec = await this.#run('images', 'readonly', (s) => s.get(id));
    return rec?.blob ? { id: rec.id, source: rec.blob } : null;
  }

  async saveAsset(id, blob) {
    await this.#run('images', 'readwrite', (s) => s.put({ id, blob, updated: Date.now() }));
  }

  async deleteAsset(id) {
    await this.#run('images', 'readwrite', (s) => s.delete(id));
  }

  // ---- Editable Texts ----
  async getText(id) {
    const rec = await this.#run('texts', 'readonly', (s) => s.get(id));
    return rec && typeof rec.value === 'string' ? rec.value : null;
  }

  async saveText(id, value) {
    await this.#run('texts', 'readwrite', (s) => s.put({ id, value: String(value ?? ''), updated: Date.now() }));
  }

  // ---- Albums ----
  #mapAlbum(rec) {
    if (!rec) return null;
    return {
      id: rec.id,
      name: rec.name || 'Untitled Album',
      category: rec.category || '',
      desc: rec.desc ?? rec.description ?? '',
      coverSource: rec.cover || null,
      isPublished: rec.isPublished !== false,
      created: rec.created || 0,
      updated: rec.updated || rec.created || 0,
    };
  }

  async listAlbums() {
    const rows = await this.#run('albums', 'readonly', (s) => s.getAll());
    return (rows || []).map((r) => this.#mapAlbum(r)).sort((a, b) => a.created - b.created);
  }

  async getAlbum(id) {
    const row = await this.#run('albums', 'readonly', (s) => s.get(id));
    return this.#mapAlbum(row);
  }

  async createAlbum({ id, name, category = '', desc = '', isPublished = true }) {
    const now = Date.now();
    const record = {
      id: id || uid(),
      name: name.trim(),
      category: category.trim(),
      desc: desc.trim(),
      isPublished: Boolean(isPublished),
      created: now,
      updated: now,
    };
    await this.#run('albums', 'readwrite', (s) => s.put(record));
    return this.#mapAlbum(record);
  }

  async updateAlbum(id, patch) {
    const existing = await this.#run('albums', 'readonly', (s) => s.get(id));
    if (!existing) throw new Error('Album no longer exists.');
    const next = {
      ...existing,
      ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
      ...(patch.category !== undefined ? { category: patch.category.trim() } : {}),
      ...(patch.desc !== undefined ? { desc: patch.desc.trim() } : {}),
      ...(patch.isPublished !== undefined ? { isPublished: Boolean(patch.isPublished) } : {}),
      ...(patch.cover !== undefined ? { cover: patch.cover } : {}),
      updated: Date.now(),
    };
    await this.#run('albums', 'readwrite', (s) => s.put(next));
    return this.#mapAlbum(next);
  }

  async deleteAlbum(id) {
    const photos = await this.#run('photos', 'readonly', (s) => s.index('album').getAll(id));
    await new Promise((resolve, reject) => {
      const tx = this.db.transaction(['albums', 'photos'], 'readwrite');
      const photoStore = tx.objectStore('photos');
      for (const p of photos || []) photoStore.delete(p.id);
      tx.objectStore('albums').delete(id);
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
      tx.onerror = () => reject(tx.error);
    });
  }

  // ---- Photos ----
  #mapPhoto(rec) {
    if (!rec) return null;
    return {
      id: rec.id,
      albumId: rec.albumId,
      name: rec.name || 'photo',
      caption: rec.caption || '',
      fullSource: rec.full || rec.thumb || null,
      thumbSource: rec.thumb || rec.full || null,
      hash: rec.hash || null,
      w: rec.w || 0,
      h: rec.h || 0,
      sizeBytes: rec.sizeBytes || (rec.full?.size ?? 0),
      mimeType: rec.mimeType || rec.full?.type || 'image/webp',
      added: rec.added || 0,
      uploadedBy: null,
      uploadedByName: '',
    };
  }

  async listAllPhotos() {
    const rows = await this.#run('photos', 'readonly', (s) => s.getAll());
    return (rows || []).map((r) => this.#mapPhoto(r)).sort((a, b) => b.added - a.added);
  }

  async listPhotosByAlbum(albumId) {
    const rows = await this.#run('photos', 'readonly', (s) => s.index('album').getAll(albumId));
    return (rows || []).map((r) => this.#mapPhoto(r)).sort((a, b) => b.added - a.added);
  }

  async addPhoto({ id, albumId, name, caption = '', full, thumb, hash, w, h, sizeBytes, mimeType }) {
    const albumExists = await this.#run('albums', 'readonly', (s) => s.get(albumId));
    if (!albumExists) throw new Error('Destination album no longer exists.');
    const record = {
      id: id || uid(),
      albumId,
      name,
      caption: caption.trim(),
      full,
      thumb,
      hash,
      w,
      h,
      sizeBytes: sizeBytes ?? full.size,
      mimeType: mimeType ?? full.type,
      added: Date.now(),
    };
    await this.#run('photos', 'readwrite', (s) => s.put(record));
    await this.updateAlbum(albumId, {}); // touch album updated timestamp
    return this.#mapPhoto(record);
  }

  async updatePhoto(id, patch) {
    const existing = await this.#run('photos', 'readonly', (s) => s.get(id));
    if (!existing) throw new Error('Photo no longer exists.');
    const next = {
      ...existing,
      ...(patch.caption !== undefined ? { caption: patch.caption.trim() } : {}),
      ...(patch.albumId !== undefined ? { albumId: patch.albumId } : {}),
    };
    if (patch.albumId && patch.albumId !== existing.albumId) {
      const target = await this.#run('albums', 'readonly', (s) => s.get(patch.albumId));
      if (!target) throw new Error('Target album no longer exists.');
    }
    await this.#run('photos', 'readwrite', (s) => s.put(next));
    return this.#mapPhoto(next);
  }

  async deletePhoto(id) {
    await this.#run('photos', 'readwrite', (s) => s.delete(id));
  }

  async setPhotoAsCover(photoId, albumId) {
    const p = await this.#run('photos', 'readonly', (s) => s.get(photoId));
    if (!p) throw new Error('Photo not found.');
    const coverBlob = p.thumb || p.full;
    await this.updateAlbum(albumId, { cover: coverBlob });
  }

  // ---- Members ----
  #mapMember(rec) {
    if (!rec) return null;
    return {
      id: rec.id,
      name: rec.name || 'Unnamed',
      nick: rec.nick || '',
      about: rec.about || '',
      ig: rec.ig || '',
      tel: rec.tel ?? rec.phone ?? '',
      showContactPublic: Boolean(rec.showContactPublic),
      photoSource: rec.photo || null,
      userId: null,
    };
  }

  async listMembers() {
    const rows = await this.#run('members', 'readonly', (s) => s.getAll());
    return (rows || []).map((r) => this.#mapMember(r)).sort((a, b) => a.name.localeCompare(b.name));
  }

  async getMember(id) {
    const row = await this.#run('members', 'readonly', (s) => s.get(id));
    return this.#mapMember(row);
  }

  async saveMember(data) {
    const id = data.id || uid();
    const existing = await this.#run('members', 'readonly', (s) => s.get(id));
    const record = {
      ...(existing || {}),
      id,
      name: data.name.trim(),
      nick: (data.nick || '').trim(),
      about: (data.about || '').trim(),
      ig: (data.ig || '').trim(),
      tel: (data.tel || '').trim(),
      showContactPublic: Boolean(data.showContactPublic),
      ...(data.photo !== undefined ? { photo: data.photo } : {}),
    };
    await this.#run('members', 'readwrite', (s) => s.put(record));
    return this.#mapMember(record);
  }

  async deleteMember(id) {
    await this.#run('members', 'readwrite', (s) => s.delete(id));
  }

  // ---- Raw Snapshot for Cloud Migration & Backup ----
  async exportRawBackup() {
    const out = { app: 'fuerza-catorza', version: 2, exportedAt: new Date().toISOString() };
    for (const store of Object.keys(BLOB_FIELDS)) {
      const rows = await this.#run(store, 'readonly', (s) => s.getAll());
      const serialized = [];
      for (const row of rows || []) {
        const copy = { ...row };
        for (const field of BLOB_FIELDS[store]) {
          if (copy[field] instanceof Blob) {
            copy[field] = await blobToDataUrl(copy[field]);
          }
        }
        serialized.push(copy);
      }
      out[store] = serialized;
    }
    return out;
  }

  async getRawSnapshotForMigration() {
    const out = {};
    for (const store of Object.keys(BLOB_FIELDS)) {
      out[store] = await this.#run(store, 'readonly', (s) => s.getAll());
    }
    return out;
  }

  parseBackupJson(text) {
    const data = JSON.parse(text);
    if (!data || data.app !== 'fuerza-catorza') {
      throw new Error('Not a valid Fuerza Catorza backup file.');
    }
    data.members ??= [];
    for (const store of Object.keys(BLOB_FIELDS)) {
      if (!Array.isArray(data[store])) {
        throw new Error(`Backup is missing "${store}" collection.`);
      }
      for (const rec of data[store]) {
        if (!rec || typeof rec.id !== 'string' || !rec.id.trim()) {
          throw new Error(`Backup contains an invalid record in "${store}".`);
        }
        for (const field of BLOB_FIELDS[store]) {
          if (rec[field]) {
            rec[field] = dataUrlToBlob(rec[field]);
          }
        }
      }
    }
    // Verify photo references to albums (warn on orphans rather than crashing)
    const albumIds = new Set(data.albums.map((a) => a.id));
    const orphanCount = data.photos.filter((p) => !albumIds.has(p.albumId)).length;
    return {
      data,
      summary: {
        albums: data.albums.length,
        photos: data.photos.length,
        members: data.members.length,
        assets: data.images.length,
        texts: data.texts.filter((t) => t.id !== '_seeded').length,
        orphans: orphanCount,
      },
    };
  }

  async importParsedBackup(data, { replaceExisting = false } = {}) {
    await new Promise((resolve, reject) => {
      const storeNames = Object.keys(BLOB_FIELDS);
      const tx = this.db.transaction(storeNames, 'readwrite');
      for (const name of storeNames) {
        const store = tx.objectStore(name);
        if (replaceExisting) store.clear();
        for (const rec of data[name]) {
          // Drop orphan photos that reference non-existent albums
          if (name === 'photos' && !data.albums.some((a) => a.id === rec.albumId)) continue;
          store.put(rec);
        }
      }
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error || new Error('Restore aborted.'));
      tx.onerror = () => reject(tx.error || new Error('Restore failed.'));
    });
  }
}
