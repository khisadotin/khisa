import * as SQLite from 'expo-sqlite';

import {
  deleteMediaFile,
  deleteReleaseMedia,
  getMediaFolderSize,
  saveCoverImage,
  saveMorePhoto,
} from '../storage/media';
import {
  MAX_MORE_PHOTOS,
  type CatalogStats,
  type Format,
  type ListReleasesOptions,
  type PickedImage,
  type Release,
  type ReleaseInput,
  type ReleasePhoto,
  type ReleaseWithPhotos,
  type SortKey,
} from '../types';
import { DATABASE_NAME, MIGRATIONS, PRAGMAS_SQL, SCHEMA_VERSION } from './schema';

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

async function openAndMigrate(): Promise<SQLite.SQLiteDatabase> {
  const db = await SQLite.openDatabaseAsync(DATABASE_NAME);
  await db.execAsync(PRAGMAS_SQL);

  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  let version = row?.user_version ?? 0;

  while (version < SCHEMA_VERSION) {
    const migration = MIGRATIONS[version];
    if (!migration) {
      throw new Error(`Missing database migration for version ${version + 1}`);
    }
    const next = version + 1;
    await db.withTransactionAsync(async () => {
      await db.execAsync(migration);
      await db.execAsync(`PRAGMA user_version = ${next}`);
    });
    version = next;
  }

  return db;
}

/** Returns the shared database connection, opening and migrating it on first use. */
export function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = openAndMigrate().catch((error: unknown) => {
      dbPromise = null;
      throw error;
    });
  }
  return dbPromise;
}

/** Call once on app start (from the root layout) so the schema exists before any screen queries. */
export async function initDatabase(): Promise<void> {
  await getDb();
}

export function newId(): string {
  const time = Date.now().toString(36);
  const random = Math.random().toString(36).slice(2, 10).padEnd(8, '0');
  const random2 = Math.random().toString(36).slice(2, 6).padEnd(4, '0');
  return `${time}-${random}${random2}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

function cleanText(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function cleanInput(input: ReleaseInput): ReleaseInput {
  const title = input.title.trim();
  const artist = input.artist.trim();
  if (!title) throw new Error('Title is required.');
  if (!artist) throw new Error('Artist is required.');
  if (input.format !== 'vinyl' && input.format !== 'cd') {
    throw new Error('Format must be Vinyl or CD.');
  }
  const year =
    input.year === null || Number.isNaN(input.year) ? null : Math.trunc(Number(input.year));
  return {
    format: input.format,
    title,
    artist,
    year,
    catalog_no: cleanText(input.catalog_no),
    edition: cleanText(input.edition),
    condition: cleanText(input.condition),
    notes: cleanText(input.notes),
  };
}

const ORDER_BY: Record<SortKey, string> = {
  recent: 'created_at DESC, id DESC',
  artist: 'artist COLLATE NOCASE ASC, year ASC, title COLLATE NOCASE ASC',
  title: 'title COLLATE NOCASE ASC, artist COLLATE NOCASE ASC',
  year: '(year IS NULL) ASC, year ASC, artist COLLATE NOCASE ASC, title COLLATE NOCASE ASC',
};

function escapeLike(term: string): string {
  return term.replace(/[\\%_]/g, (char) => `\\${char}`);
}

// ---------------------------------------------------------------------------
// Releases: reads
// ---------------------------------------------------------------------------

export async function listReleases(options: ListReleasesOptions = {}): Promise<Release[]> {
  const db = await getDb();
  const where: string[] = [];
  const params: (string | number)[] = [];

  if (options.format && options.format !== 'all') {
    where.push('format = ?');
    params.push(options.format);
  }

  const search = options.search?.trim();
  if (search) {
    const pattern = `%${escapeLike(search.toLowerCase())}%`;
    where.push(
      "(LOWER(title) LIKE ? ESCAPE '\\' OR LOWER(artist) LIKE ? ESCAPE '\\' OR LOWER(IFNULL(catalog_no, '')) LIKE ? ESCAPE '\\' OR CAST(IFNULL(year, '') AS TEXT) LIKE ? ESCAPE '\\')",
    );
    params.push(pattern, pattern, pattern, pattern);
  }

  const sql = `SELECT * FROM releases ${
    where.length ? `WHERE ${where.join(' AND ')}` : ''
  } ORDER BY ${ORDER_BY[options.sort ?? 'recent']}`;

  return db.getAllAsync<Release>(sql, params);
}

export async function getRelease(id: string): Promise<Release | null> {
  const db = await getDb();
  return db.getFirstAsync<Release>('SELECT * FROM releases WHERE id = ?', [id]);
}

export async function listPhotos(releaseId: string): Promise<ReleasePhoto[]> {
  const db = await getDb();
  return db.getAllAsync<ReleasePhoto>(
    'SELECT * FROM release_photos WHERE release_id = ? ORDER BY sort_order ASC',
    [releaseId],
  );
}

export async function getReleaseWithPhotos(id: string): Promise<ReleaseWithPhotos | null> {
  const release = await getRelease(id);
  if (!release) return null;
  const photos = await listPhotos(id);
  return { ...release, photos };
}

export async function countPhotos(releaseId: string): Promise<number> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ n: number }>(
    'SELECT COUNT(*) AS n FROM release_photos WHERE release_id = ?',
    [releaseId],
  );
  return row?.n ?? 0;
}

/**
 * Looks for an existing release with the same artist, title and format (case-insensitive).
 * Pass `excludeId` when editing so a release never matches itself.
 */
export async function findDuplicateRelease(
  candidate: { artist: string; title: string; format: Format },
  excludeId?: string,
): Promise<Release | null> {
  const db = await getDb();
  const artist = candidate.artist.trim().toLowerCase();
  const title = candidate.title.trim().toLowerCase();
  if (!artist || !title) return null;

  return db.getFirstAsync<Release>(
    `SELECT * FROM releases
     WHERE LOWER(artist) = ? AND LOWER(title) = ? AND format = ? AND id <> ?
     LIMIT 1`,
    [artist, title, candidate.format, excludeId ?? ''],
  );
}

// ---------------------------------------------------------------------------
// Releases: writes
// ---------------------------------------------------------------------------

export interface CreateReleaseMedia {
  cover?: PickedImage | null;
  photos?: PickedImage[];
}

/**
 * Creates a release: copies and compresses the picked images into
 * `releases/<id>/`, then inserts the release and its photo rows in one transaction.
 * If anything fails, the copied files are removed again.
 */
export async function createRelease(
  input: ReleaseInput,
  media: CreateReleaseMedia = {},
): Promise<Release> {
  const clean = cleanInput(input);
  const id = newId();
  const createdAt = nowIso();
  const pickedPhotos = media.photos ?? [];

  if (pickedPhotos.length > MAX_MORE_PHOTOS) {
    throw new Error(`A release can have at most ${MAX_MORE_PHOTOS} extra photos.`);
  }

  try {
    const cover = media.cover ? await saveCoverImage(id, media.cover) : null;
    const photoPaths: string[] = [];
    for (const picked of pickedPhotos) {
      photoPaths.push(await saveMorePhoto(id, picked));
    }

    const release: Release = {
      id,
      ...clean,
      cover_path: cover?.coverPath ?? null,
      thumb_path: cover?.thumbPath ?? null,
      created_at: createdAt,
    };

    const db = await getDb();
    await db.withTransactionAsync(async () => {
      await insertReleaseRow(db, release);
      for (let index = 0; index < photoPaths.length; index += 1) {
        await insertPhotoRow(db, {
          id: newId(),
          release_id: id,
          file_path: photoPaths[index],
          sort_order: index + 1,
          created_at: createdAt,
        });
      }
    });

    return release;
  } catch (error) {
    deleteReleaseMedia(id);
    throw error;
  }
}

export interface UpdateReleaseMedia {
  /** A new cover to replace the existing one. Omit to keep the current cover. */
  cover?: PickedImage | null;
  /** Remove the current cover without replacing it. Ignored when `cover` is set. */
  removeCover?: boolean;
  /** Extra photos appended after the existing ones. */
  newPhotos?: PickedImage[];
}

/**
 * Updates the text fields of a release and optionally swaps its cover and/or appends photos.
 * Old cover files are deleted only after the database commit succeeds.
 */
export async function updateRelease(
  id: string,
  input: ReleaseInput,
  media: UpdateReleaseMedia = {},
): Promise<Release> {
  const db = await getDb();
  const existing = await getRelease(id);
  if (!existing) throw new Error('This release no longer exists.');

  const clean = cleanInput(input);
  const newPhotos = media.newPhotos ?? [];
  const existingCount = await countPhotos(id);
  if (existingCount + newPhotos.length > MAX_MORE_PHOTOS) {
    throw new Error(
      `A release can have at most ${MAX_MORE_PHOTOS} extra photos (${existingCount} already saved).`,
    );
  }

  const createdFiles: string[] = [];
  try {
    let coverPath = existing.cover_path;
    let thumbPath = existing.thumb_path;

    if (media.cover) {
      const saved = await saveCoverImage(id, media.cover);
      createdFiles.push(saved.coverPath, saved.thumbPath);
      coverPath = saved.coverPath;
      thumbPath = saved.thumbPath;
    } else if (media.removeCover) {
      coverPath = null;
      thumbPath = null;
    }

    const photoPaths: string[] = [];
    for (const picked of newPhotos) {
      const path = await saveMorePhoto(id, picked);
      createdFiles.push(path);
      photoPaths.push(path);
    }

    const updated: Release = {
      ...existing,
      ...clean,
      cover_path: coverPath,
      thumb_path: thumbPath,
    };

    const createdAt = nowIso();
    await db.withTransactionAsync(async () => {
      await db.runAsync(
        `UPDATE releases SET
           format = ?, title = ?, artist = ?, year = ?, catalog_no = ?, edition = ?,
           condition = ?, notes = ?, cover_path = ?, thumb_path = ?
         WHERE id = ?`,
        [
          updated.format,
          updated.title,
          updated.artist,
          updated.year,
          updated.catalog_no,
          updated.edition,
          updated.condition,
          updated.notes,
          updated.cover_path,
          updated.thumb_path,
          id,
        ],
      );
      for (let index = 0; index < photoPaths.length; index += 1) {
        await insertPhotoRow(db, {
          id: newId(),
          release_id: id,
          file_path: photoPaths[index],
          sort_order: existingCount + index + 1,
          created_at: createdAt,
        });
      }
    });

    if (existing.cover_path && existing.cover_path !== updated.cover_path) {
      deleteMediaFile(existing.cover_path);
    }
    if (existing.thumb_path && existing.thumb_path !== updated.thumb_path) {
      deleteMediaFile(existing.thumb_path);
    }

    return updated;
  } catch (error) {
    createdFiles.forEach(deleteMediaFile);
    throw error;
  }
}

/** Deletes a release, its photo rows (via ON DELETE CASCADE) and its whole media folder. */
export async function deleteRelease(id: string): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM releases WHERE id = ?', [id]);
  deleteReleaseMedia(id);
}

// ---------------------------------------------------------------------------
// More photos
// ---------------------------------------------------------------------------

/** Appends photos to a release, enforcing the 10-photo limit. Returns the full updated list. */
export async function addPhotos(releaseId: string, picked: PickedImage[]): Promise<ReleasePhoto[]> {
  if (picked.length === 0) return listPhotos(releaseId);

  const db = await getDb();
  const existingCount = await countPhotos(releaseId);
  const remaining = MAX_MORE_PHOTOS - existingCount;
  if (remaining <= 0) {
    throw new Error(`This release already has ${MAX_MORE_PHOTOS} photos.`);
  }
  if (picked.length > remaining) {
    throw new Error(`You can add ${remaining} more photo${remaining === 1 ? '' : 's'}.`);
  }

  const savedPaths: string[] = [];
  try {
    for (const image of picked) {
      savedPaths.push(await saveMorePhoto(releaseId, image));
    }
    const createdAt = nowIso();
    await db.withTransactionAsync(async () => {
      for (let index = 0; index < savedPaths.length; index += 1) {
        await insertPhotoRow(db, {
          id: newId(),
          release_id: releaseId,
          file_path: savedPaths[index],
          sort_order: existingCount + index + 1,
          created_at: createdAt,
        });
      }
    });
  } catch (error) {
    savedPaths.forEach(deleteMediaFile);
    throw error;
  }

  return listPhotos(releaseId);
}

/**
 * Rewrites the photo order for a release. `orderedIds` must contain exactly the release's photo ids.
 * Rows are deleted and re-inserted inside one transaction so UNIQUE (release_id, sort_order)
 * and CHECK (sort_order BETWEEN 1 AND 10) are never violated mid-update.
 */
export async function reorderPhotos(
  releaseId: string,
  orderedIds: string[],
): Promise<ReleasePhoto[]> {
  const db = await getDb();
  const current = await listPhotos(releaseId);
  const byId = new Map(current.map((photo) => [photo.id, photo]));

  if (orderedIds.length !== current.length || orderedIds.some((photoId) => !byId.has(photoId))) {
    throw new Error('Photo order is out of date. Please try again.');
  }

  await db.withTransactionAsync(async () => {
    await db.runAsync('DELETE FROM release_photos WHERE release_id = ?', [releaseId]);
    for (let index = 0; index < orderedIds.length; index += 1) {
      const photo = byId.get(orderedIds[index]) as ReleasePhoto;
      await insertPhotoRow(db, { ...photo, sort_order: index + 1 });
    }
  });

  return listPhotos(releaseId);
}

/** Moves one photo a single step left (-1) or right (+1). Returns the updated list. */
export async function movePhoto(
  releaseId: string,
  photoId: string,
  direction: -1 | 1,
): Promise<ReleasePhoto[]> {
  const current = await listPhotos(releaseId);
  const ids = current.map((photo) => photo.id);
  const from = ids.indexOf(photoId);
  const to = from + direction;
  if (from < 0 || to < 0 || to >= ids.length) return current;
  [ids[from], ids[to]] = [ids[to], ids[from]];
  return reorderPhotos(releaseId, ids);
}

/** Deletes a photo row and its file, then closes the gap in sort_order. */
export async function deletePhoto(photoId: string): Promise<ReleasePhoto[]> {
  const db = await getDb();
  const photo = await db.getFirstAsync<ReleasePhoto>('SELECT * FROM release_photos WHERE id = ?', [
    photoId,
  ]);
  if (!photo) return [];

  const remaining = (await listPhotos(photo.release_id)).filter((p) => p.id !== photoId);
  await db.withTransactionAsync(async () => {
    await db.runAsync('DELETE FROM release_photos WHERE release_id = ?', [photo.release_id]);
    for (let index = 0; index < remaining.length; index += 1) {
      await insertPhotoRow(db, { ...remaining[index], sort_order: index + 1 });
    }
  });
  deleteMediaFile(photo.file_path);

  return listPhotos(photo.release_id);
}

// ---------------------------------------------------------------------------
// Stats & backup helpers
// ---------------------------------------------------------------------------

export async function getCatalogStats(): Promise<CatalogStats> {
  const db = await getDb();
  const counts = await db.getFirstAsync<{ total: number; vinyl: number; cd: number }>(
    `SELECT
       COUNT(*) AS total,
       IFNULL(SUM(CASE WHEN format = 'vinyl' THEN 1 ELSE 0 END), 0) AS vinyl,
       IFNULL(SUM(CASE WHEN format = 'cd' THEN 1 ELSE 0 END), 0) AS cd
     FROM releases`,
  );
  const photos = await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM release_photos');

  return {
    totalReleases: counts?.total ?? 0,
    totalVinyl: counts?.vinyl ?? 0,
    totalCd: counts?.cd ?? 0,
    totalPhotos: photos?.n ?? 0,
    mediaBytes: getMediaFolderSize(),
  };
}

export async function getAllRowsForBackup(): Promise<{
  releases: Release[];
  release_photos: ReleasePhoto[];
}> {
  const db = await getDb();
  const releases = await db.getAllAsync<Release>('SELECT * FROM releases ORDER BY created_at ASC');
  const releasePhotos = await db.getAllAsync<ReleasePhoto>(
    'SELECT * FROM release_photos ORDER BY release_id ASC, sort_order ASC',
  );
  return { releases, release_photos: releasePhotos };
}

// ---------------------------------------------------------------------------
// Low-level row writers (shared with the restore service)
// ---------------------------------------------------------------------------

export async function insertReleaseRow(db: SQLite.SQLiteDatabase, release: Release): Promise<void> {
  await db.runAsync(
    `INSERT INTO releases
       (id, format, title, artist, year, catalog_no, edition, condition, notes, cover_path, thumb_path, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      release.id,
      release.format,
      release.title,
      release.artist,
      release.year,
      release.catalog_no,
      release.edition,
      release.condition,
      release.notes,
      release.cover_path,
      release.thumb_path,
      release.created_at,
    ],
  );
}

export async function insertPhotoRow(db: SQLite.SQLiteDatabase, photo: ReleasePhoto): Promise<void> {
  await db.runAsync(
    `INSERT INTO release_photos (id, release_id, file_path, sort_order, created_at)
     VALUES (?, ?, ?, ?, ?)`,
    [photo.id, photo.release_id, photo.file_path, photo.sort_order, photo.created_at],
  );
}
