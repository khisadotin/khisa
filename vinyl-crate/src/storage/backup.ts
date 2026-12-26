import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import JSZip from 'jszip';

import { getAllRowsForBackup, getDb, insertPhotoRow, insertReleaseRow, nowIso } from '../db/client';
import {
  MAX_MORE_PHOTOS,
  type BackupCatalog,
  type BackupPhase,
  type ExportResult,
  type ProgressCallback,
  type Release,
  type ReleasePhoto,
  type RestoreMode,
  type RestoreSummary,
} from '../types';
import {
  deleteAllMedia,
  ensureDirectory,
  isSafeId,
  isSafeMediaPath,
  mediaFile,
} from './media';

export const CATALOG_FILE = 'catalog.json';
export const BACKUP_VERSION = 1;

const ZIP_MIME_TYPES = ['application/zip', 'application/x-zip-compressed'];
/** Buffer zip output and flush to disk in ~1 MB writes instead of thousands of tiny ones. */
const WRITE_CHUNK_BYTES = 1024 * 1024;

function report(
  onProgress: ProgressCallback | undefined,
  phase: BackupPhase,
  label: string,
  current = 0,
  total = 0,
): void {
  onProgress?.({ phase, label, current, total });
}

function localDateStamp(date = new Date()): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

/** Every distinct media path referenced by the catalog, in a stable order. */
function collectMediaPaths(releases: Release[], photos: ReleasePhoto[]): string[] {
  const paths = new Set<string>();
  for (const release of releases) {
    if (release.cover_path && isSafeMediaPath(release.cover_path)) paths.add(release.cover_path);
    if (release.thumb_path && isSafeMediaPath(release.thumb_path)) paths.add(release.thumb_path);
  }
  for (const photo of photos) {
    if (isSafeMediaPath(photo.file_path)) paths.add(photo.file_path);
  }
  return [...paths];
}

/**
 * Streams the zip to disk chunk by chunk so the finished archive never has to sit in memory
 * as one giant buffer next to the source images.
 */
function writeZipToFile(
  zip: JSZip,
  target: File,
  onPercent: (percent: number) => void,
): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    if (target.exists) target.delete();
    target.create({ overwrite: true });
    const handle = target.open();

    let pending: Uint8Array[] = [];
    let pendingBytes = 0;
    let written = 0;
    let lastPercent = -1;
    let settled = false;

    const flush = () => {
      if (pendingBytes === 0) return;
      const merged = new Uint8Array(pendingBytes);
      let offset = 0;
      for (const chunk of pending) {
        merged.set(chunk, offset);
        offset += chunk.length;
      }
      handle.writeBytesSync(merged);
      written += merged.length;
      pending = [];
      pendingBytes = 0;
    };

    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      try {
        handle.close();
      } catch {
        // The handle may already be closed.
      }
      if (target.exists) target.delete();
      reject(error instanceof Error ? error : new Error(String(error)));
    };

    zip
      .generateInternalStream({
        type: 'uint8array',
        compression: 'STORE',
        platform: 'UNIX',
      })
      .on('data', (chunk, metadata) => {
        if (settled) return;
        try {
          pending.push(chunk);
          pendingBytes += chunk.length;
          if (pendingBytes >= WRITE_CHUNK_BYTES) flush();
          const percent = Math.floor(metadata.percent);
          if (percent !== lastPercent) {
            lastPercent = percent;
            onPercent(percent);
          }
        } catch (error) {
          fail(error);
        }
      })
      .on('error', fail)
      .on('end', () => {
        if (settled) return;
        try {
          flush();
          handle.close();
          settled = true;
          onPercent(100);
          resolve(written);
        } catch (error) {
          fail(error);
        }
      })
      .resume();
  });
}

/**
 * Builds `vinyl-cd-backup-YYYY-MM-DD.zip` in the cache directory containing `catalog.json`
 * plus every referenced image at its original relative path, then opens the share sheet.
 */
export async function exportBackup(onProgress?: ProgressCallback): Promise<ExportResult> {
  report(onProgress, 'reading-catalog', 'Reading catalog…');
  const { releases, release_photos } = await getAllRowsForBackup();

  const catalog: BackupCatalog = {
    version: BACKUP_VERSION,
    exportedAt: nowIso(),
    releases,
    release_photos,
  };

  const zip = new JSZip();
  zip.file(CATALOG_FILE, JSON.stringify(catalog, null, 2), { compression: 'DEFLATE' });

  const paths = collectMediaPaths(releases, release_photos);
  let fileCount = 0;
  for (let index = 0; index < paths.length; index += 1) {
    const path = paths[index];
    report(onProgress, 'collecting-files', `Adding photos ${index + 1} / ${paths.length}`, index, paths.length);
    const file = mediaFile(path);
    if (!file.exists) continue;
    zip.file(path, await file.bytes(), { binary: true, compression: 'STORE' });
    fileCount += 1;
  }
  report(onProgress, 'collecting-files', 'Photos added', paths.length, paths.length);

  const target = new File(Paths.cache, `vinyl-cd-backup-${localDateStamp()}.zip`);
  const bytes = await writeZipToFile(zip, target, (percent) =>
    report(onProgress, 'writing-zip', `Writing zip ${percent}%`, percent, 100),
  );

  let shared = false;
  if (await Sharing.isAvailableAsync()) {
    report(onProgress, 'sharing', 'Opening share sheet…');
    await Sharing.shareAsync(target.uri, {
      mimeType: 'application/zip',
      UTI: 'public.zip-archive',
      dialogTitle: 'Save collection backup',
    });
    shared = true;
  }

  report(onProgress, 'done', 'Backup ready');
  return {
    uri: target.uri,
    releases: releases.length,
    photos: release_photos.length,
    files: fileCount,
    bytes,
    shared,
  };
}

// ---------------------------------------------------------------------------
// Restore: validation
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function optionalString(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

function optionalYear(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const year = typeof value === 'number' ? value : Number(value);
  return Number.isInteger(year) ? year : null;
}

function validTimestamp(value: unknown): string {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : nowIso();
}

/** A media path is accepted only if it is safe and lives in that release's own folder. */
function ownedMediaPath(value: unknown, releaseId: string): string | null {
  if (!isSafeMediaPath(value)) return null;
  return value.split('/')[1] === releaseId ? value : null;
}

function parseRelease(raw: unknown, index: number): Release {
  const where = `Release #${index + 1}`;
  if (!isRecord(raw)) throw new Error(`${where} is not an object.`);
  if (!isSafeId(raw.id)) throw new Error(`${where} has an invalid id.`);
  if (raw.format !== 'vinyl' && raw.format !== 'cd') {
    throw new Error(`${where} has an unknown format "${String(raw.format)}".`);
  }
  const title = optionalString(raw.title);
  const artist = optionalString(raw.artist);
  if (!title) throw new Error(`${where} is missing a title.`);
  if (!artist) throw new Error(`${where} is missing an artist.`);

  return {
    id: raw.id,
    format: raw.format,
    title,
    artist,
    year: optionalYear(raw.year),
    catalog_no: optionalString(raw.catalog_no),
    edition: optionalString(raw.edition),
    condition: optionalString(raw.condition),
    notes: optionalString(raw.notes),
    cover_path: ownedMediaPath(raw.cover_path, raw.id),
    thumb_path: ownedMediaPath(raw.thumb_path, raw.id),
    created_at: validTimestamp(raw.created_at),
  };
}

function parsePhoto(raw: unknown, index: number): ReleasePhoto | null {
  const where = `Photo #${index + 1}`;
  if (!isRecord(raw)) throw new Error(`${where} is not an object.`);
  if (!isSafeId(raw.id)) throw new Error(`${where} has an invalid id.`);
  if (!isSafeId(raw.release_id)) throw new Error(`${where} has an invalid release_id.`);
  const filePath = ownedMediaPath(raw.file_path, raw.release_id);
  if (!filePath) return null;
  const sortOrder = typeof raw.sort_order === 'number' ? raw.sort_order : Number(raw.sort_order);

  return {
    id: raw.id,
    release_id: raw.release_id,
    file_path: filePath,
    sort_order: Number.isFinite(sortOrder) ? sortOrder : Number.MAX_SAFE_INTEGER,
    created_at: validTimestamp(raw.created_at),
  };
}

/**
 * Validates `catalog.json` and normalises it: duplicate ids are dropped, photos of unknown
 * releases are dropped, and each release keeps at most 10 photos renumbered 1..n.
 */
export function validateCatalog(json: unknown): BackupCatalog {
  if (!isRecord(json)) throw new Error('catalog.json is not a JSON object.');
  if (json.version !== BACKUP_VERSION) {
    throw new Error(
      `Unsupported backup version "${String(json.version)}". This app reads version ${BACKUP_VERSION}.`,
    );
  }
  if (!Array.isArray(json.releases)) throw new Error('catalog.json has no "releases" array.');
  if (!Array.isArray(json.release_photos)) {
    throw new Error('catalog.json has no "release_photos" array.');
  }

  const releases: Release[] = [];
  const releaseIds = new Set<string>();
  json.releases.forEach((raw, index) => {
    const release = parseRelease(raw, index);
    if (releaseIds.has(release.id)) return;
    releaseIds.add(release.id);
    releases.push(release);
  });

  const photoIds = new Set<string>();
  const photosByRelease = new Map<string, ReleasePhoto[]>();
  json.release_photos.forEach((raw, index) => {
    const photo = parsePhoto(raw, index);
    if (!photo || photoIds.has(photo.id) || !releaseIds.has(photo.release_id)) return;
    photoIds.add(photo.id);
    const list = photosByRelease.get(photo.release_id) ?? [];
    list.push(photo);
    photosByRelease.set(photo.release_id, list);
  });

  const releasePhotos: ReleasePhoto[] = [];
  for (const list of photosByRelease.values()) {
    list
      .sort((a, b) => a.sort_order - b.sort_order)
      .slice(0, MAX_MORE_PHOTOS)
      .forEach((photo, index) => releasePhotos.push({ ...photo, sort_order: index + 1 }));
  }

  return {
    version: BACKUP_VERSION,
    exportedAt: validTimestamp(json.exportedAt),
    releases,
    release_photos: releasePhotos,
  };
}

// ---------------------------------------------------------------------------
// Restore: pick + open
// ---------------------------------------------------------------------------

export interface OpenedBackup {
  zip: JSZip;
  catalog: BackupCatalog;
  fileName: string;
  releaseCount: number;
  photoCount: number;
  exportedAt: string;
}

/** Shows the document picker for a `.zip`. Returns null if the user cancels. */
export async function pickBackupFile(): Promise<{ uri: string; name: string } | null> {
  const result = await DocumentPicker.getDocumentAsync({
    type: ZIP_MIME_TYPES,
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (result.canceled || !result.assets?.length) return null;
  const asset = result.assets[0];
  return { uri: asset.uri, name: asset.name };
}

/**
 * Loads the zip into memory and validates `catalog.json`, without touching the library.
 * Use the returned summary to ask the user how to restore (Merge or Replace All).
 */
export async function openBackup(
  source: { uri: string; name: string },
  onProgress?: ProgressCallback,
): Promise<OpenedBackup> {
  report(onProgress, 'opening-zip', 'Opening backup…');
  const pickedFile = new File(source.uri);

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(await pickedFile.bytes());
  } catch (error) {
    throw new Error(`This file is not a valid zip archive. (${errorMessage(error)})`);
  } finally {
    // The picker copied the file into our cache; the zip is in memory now, so free the disk.
    try {
      if (pickedFile.uri.startsWith(Paths.cache.uri) && pickedFile.exists) pickedFile.delete();
    } catch {
      // Leaving a cache file behind is harmless; the OS can reclaim it.
    }
  }

  report(onProgress, 'validating', 'Checking catalog…');
  const entry = zip.file(CATALOG_FILE);
  if (!entry) throw new Error('This zip has no catalog.json. Is it a backup made by this app?');

  let json: unknown;
  try {
    json = JSON.parse(await entry.async('string'));
  } catch (error) {
    throw new Error(`catalog.json could not be read. (${errorMessage(error)})`);
  }

  const catalog = validateCatalog(json);
  return {
    zip,
    catalog,
    fileName: source.name,
    releaseCount: catalog.releases.length,
    photoCount: catalog.release_photos.length,
    exportedAt: catalog.exportedAt,
  };
}

// ---------------------------------------------------------------------------
// Restore: import
// ---------------------------------------------------------------------------

/**
 * Restores an opened backup.
 *
 * Order of operations, chosen so a failure can never leave you with an empty library:
 * 1. Work out which rows to import (Merge skips release and photo ids that already exist).
 * 2. Extract the images those rows need into a staging folder in the cache.
 * 3. One SQLite transaction: in Replace mode clear both tables, then insert every row.
 * 4. Only after the commit: in Replace mode delete `releases/`, then move staged images
 *    into `<documentDirectory>/<relativePath>`.
 */
export async function restoreBackup(
  backup: OpenedBackup,
  mode: RestoreMode,
  onProgress?: ProgressCallback,
): Promise<RestoreSummary> {
  const db = await getDb();
  const { catalog, zip } = backup;

  // 1. Decide what to import.
  let releases = catalog.releases;
  let photos = catalog.release_photos;
  let skippedDuplicates = 0;

  if (mode === 'merge') {
    const existingReleaseIds = new Set(
      (await db.getAllAsync<{ id: string }>('SELECT id FROM releases')).map((row) => row.id),
    );
    const existingPhotoIds = new Set(
      (await db.getAllAsync<{ id: string }>('SELECT id FROM release_photos')).map((row) => row.id),
    );
    releases = catalog.releases.filter((release) => !existingReleaseIds.has(release.id));
    skippedDuplicates = catalog.releases.length - releases.length;
    const importedIds = new Set(releases.map((release) => release.id));
    photos = catalog.release_photos.filter(
      (photo) => importedIds.has(photo.release_id) && !existingPhotoIds.has(photo.id),
    );
  }

  // 2. Extract needed images into staging.
  const neededPaths = collectMediaPaths(releases, photos);
  const staging = new Directory(Paths.cache, `restore-staging-${Date.now().toString(36)}`);
  ensureDirectory(staging);
  const staged = new Set<string>();

  try {
    for (let index = 0; index < neededPaths.length; index += 1) {
      const path = neededPaths[index];
      report(onProgress, 'extracting', `Extracting photos ${index + 1} / ${neededPaths.length}`, index, neededPaths.length);
      const entry = zip.file(path);
      if (!entry || entry.dir) continue;
      const data = await entry.async('uint8array');
      const releaseFolder = new Directory(staging, ...path.split('/').slice(0, 2));
      ensureDirectory(releaseFolder);
      await new File(staging, path).write(data);
      staged.add(path);
    }

    // Drop references to images that were not in the zip.
    let missingFiles = 0;
    const finalReleases = releases.map((release) => {
      const coverOk = !release.cover_path || staged.has(release.cover_path);
      const thumbOk = !release.thumb_path || staged.has(release.thumb_path);
      if (!coverOk) missingFiles += 1;
      if (!thumbOk) missingFiles += 1;
      return {
        ...release,
        cover_path: coverOk ? release.cover_path : null,
        thumb_path: thumbOk ? release.thumb_path : null,
      };
    });

    const photosByRelease = new Map<string, ReleasePhoto[]>();
    for (const photo of photos) {
      if (!staged.has(photo.file_path)) {
        missingFiles += 1;
        continue;
      }
      const list = photosByRelease.get(photo.release_id) ?? [];
      list.push(photo);
      photosByRelease.set(photo.release_id, list);
    }
    const finalPhotos: ReleasePhoto[] = [];
    for (const list of photosByRelease.values()) {
      list
        .sort((a, b) => a.sort_order - b.sort_order)
        .forEach((photo, index) => finalPhotos.push({ ...photo, sort_order: index + 1 }));
    }

    // 3. One transaction for every row.
    report(onProgress, 'importing', `Importing ${finalReleases.length} releases…`, 0, finalReleases.length);
    await db.withTransactionAsync(async () => {
      if (mode === 'replace') {
        await db.runAsync('DELETE FROM release_photos');
        await db.runAsync('DELETE FROM releases');
      }
      for (const release of finalReleases) {
        await insertReleaseRow(db, release);
      }
      for (const photo of finalPhotos) {
        await insertPhotoRow(db, photo);
      }
    });

    // 4. Swap files into place.
    report(onProgress, 'finalizing', 'Moving photos into place…', 0, staged.size);
    if (mode === 'replace') deleteAllMedia();
    let moved = 0;
    for (const path of staged) {
      const destination = mediaFile(path);
      ensureDirectory(destination.parentDirectory);
      if (destination.exists) destination.delete();
      await new File(staging, path).move(destination);
      moved += 1;
      report(onProgress, 'finalizing', `Moving photos ${moved} / ${staged.size}`, moved, staged.size);
    }

    report(onProgress, 'done', 'Restore complete');
    return {
      importedReleases: finalReleases.length,
      importedPhotos: finalPhotos.length,
      skippedDuplicates,
      missingFiles,
    };
  } finally {
    try {
      if (staging.exists) staging.delete();
    } catch (error) {
      console.warn('Could not remove restore staging folder', error);
    }
  }
}

/** Removes old backup zips left in the cache by previous exports. */
export function clearCachedBackups(): void {
  try {
    for (const entry of Paths.cache.list()) {
      if (entry instanceof File && /^vinyl-cd-backup-.*\.zip$/.test(entry.name)) {
        entry.delete();
      }
    }
  } catch (error) {
    console.warn('Could not clear cached backups', error);
  }
}
