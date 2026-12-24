/**
 * FUERZA CATORZA — Unified Storage Facade & Role-Based Permissions
 *
 * Automatically connects to Supabase Cloud Storage when configured via
 * `js/config.js` or the Cloud Setup override. Falls back cleanly to the
 * clearly-labeled Local Mode (IndexedDB v3) otherwise.
 */

import { getActiveConfig } from './config.js?v=20261224-cloud-mode-v5';
import { LocalArchiveStore } from './storage-local.js';
import { SupabaseArchiveStore } from './storage-supabase.js';

export class ArchiveService {
  constructor() {
    this.config = getActiveConfig();
    this.local = new LocalArchiveStore();
    this.cloud = null;
    this.active = this.local;
    this.initError = null;
  }

  async init() {
    // Always initialize local IndexedDB so backup/migration and fallback remain available.
    try {
      await this.local.init();
    } catch (err) {
      console.warn('Local IndexedDB unavailable:', err.message);
      this.initError = err;
    }

    if (this.config.isCloudConfigured) {
      try {
        const cloud = new SupabaseArchiveStore(this.config);
        await cloud.init();
        this.cloud = cloud;
        this.active = cloud;
        this.initError = null;
      } catch (err) {
        console.error('Supabase initialization failed, falling back to Local Mode:', err);
        this.initError = err;
        this.cloud = null;
        this.active = this.local;
      }
    }

    return this.getStatus();
  }

  isCloud() {
    return this.active.mode === 'cloud';
  }

  getAuthState() {
    if (!this.isCloud()) {
      return { user: null, profile: null, role: 'local-owner' };
    }
    return this.cloud.getAuthState();
  }

  getStatus() {
    const auth = this.getAuthState();
    return {
      mode: this.isCloud() ? 'cloud' : 'local',
      source: this.config.source,
      isCloudConfigured: this.config.isCloudConfigured,
      initError: this.initError,
      ...auth,
    };
  }

  // ---- Role-Based Access Control (UI enforcement; real security is Supabase RLS) ----
  canManageAlbums() {
    if (!this.isCloud()) return true;
    return ['admin', 'editor'].includes(this.getAuthState().role);
  }

  canUploadPhotos() {
    if (!this.isCloud()) return true;
    const role = this.getAuthState().role;
    return role === 'admin' || role === 'editor';
  }

  canEditPhoto(photo) {
    if (!this.isCloud()) return true;
    const { user, role } = this.getAuthState();
    if (role === 'admin' || role === 'editor') return true;
    if (role === 'contributor' && user && photo?.uploadedBy === user.id) return true;
    return false;
  }

  canDeletePhoto(photo) {
    return this.canEditPhoto(photo);
  }

  canManageMembers() {
    if (!this.isCloud()) return true;
    return ['admin', 'editor'].includes(this.getAuthState().role);
  }

  canEditSiteContent() {
    if (!this.isCloud()) return true;
    return ['admin', 'editor'].includes(this.getAuthState().role);
  }

  canSetCover() {
    if (!this.isCloud()) return true;
    return ['admin', 'editor'].includes(this.getAuthState().role);
  }

  // ---- Delegated Store API ----
  onArchiveChange(cb) {
    return this.cloud ? this.cloud.subscribeToArchiveChanges(cb) : () => {};
  }

  onAuthChange(cb) {
    return this.cloud ? this.cloud.onAuthChange(cb) : () => {};
  }

  getAsset(id) { return this.active.getAsset(id); }
  saveAsset(id, blob, label) { return this.active.saveAsset(id, blob, label); }
  deleteAsset(id) { return this.active.deleteAsset(id); }

  getText(id) { return this.active.getText(id); }
  saveText(id, value) { return this.active.saveText(id, value); }

  listAlbums() { return this.active.listAlbums(); }
  getAlbum(id) { return this.active.getAlbum(id); }
  createAlbum(data) { return this.active.createAlbum(data); }
  updateAlbum(id, patch) { return this.active.updateAlbum(id, patch); }
  deleteAlbum(id) { return this.active.deleteAlbum(id); }

  listAllPhotos() { return this.active.listAllPhotos(); }
  listPhotosByAlbum(albumId) { return this.active.listPhotosByAlbum(albumId); }
  addPhoto(data) { return this.active.addPhoto(data); }
  updatePhoto(id, patch) { return this.active.updatePhoto(id, patch); }
  deletePhoto(id) { return this.active.deletePhoto(id); }
  setPhotoAsCover(photoId, albumId) { return this.active.setPhotoAsCover(photoId, albumId); }

  listMembers() { return this.active.listMembers(); }
  getMember(id) { return this.active.getMember(id); }
  saveMember(data) { return this.active.saveMember(data); }
  deleteMember(id) { return this.active.deleteMember(id); }

  exportBackup() { return this.active.exportRawBackup(); }
  parseBackupJson(text) { return this.local.parseBackupJson(text); }
  importParsedBackup(data, opts) { return this.local.importParsedBackup(data, opts); }

  async migrateLocalToCloud(onProgress) {
    if (!this.isCloud()) throw new Error('Connect Supabase first before migrating.');
    return this.cloud.migrateFromLocal(this.local, onProgress);
  }
}
