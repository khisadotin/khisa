import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import type { PickedImage } from '../types';

/**
 * All media lives under `<documentDirectory>/releases/<releaseId>/`.
 * SQLite stores only the relative path (e.g. `releases/<id>/cover-<stamp>.jpg`), so the
 * database and backup zips stay portable between devices, platforms and reinstalls.
 */
export const MEDIA_ROOT = 'releases';

export const IMAGE_PRESETS = {
  cover: { width: 1200, compress: 0.85 },
  thumb: { width: 360, compress: 0.78 },
  photo: { width: 1280, compress: 0.8 },
} as const;

type Preset = (typeof IMAGE_PRESETS)[keyof typeof IMAGE_PRESETS];

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const SAFE_SEGMENT = /^[A-Za-z0-9._-]{1,128}$/;
const IMAGE_EXTENSION = /\.(jpe?g|png|webp|heic)$/i;

export function isSafeId(id: unknown): id is string {
  return typeof id === 'string' && SAFE_ID.test(id);
}

/**
 * True for paths shaped like `releases/<id>/<file>.<image-ext>`: relative, no `..`,
 * no absolute or URI prefixes. Used to keep restored zip entries inside the app sandbox.
 */
export function isSafeMediaPath(path: unknown): path is string {
  if (typeof path !== 'string' || path.length === 0 || path.length > 300) return false;
  const segments = path.split('/');
  if (segments.length !== 3) return false;
  const [root, releaseId, fileName] = segments;
  return (
    root === MEDIA_ROOT &&
    SAFE_ID.test(releaseId) &&
    SAFE_SEGMENT.test(fileName) &&
    fileName !== '.' &&
    fileName !== '..' &&
    IMAGE_EXTENSION.test(fileName)
  );
}

/** The `releases/` directory inside the app's document directory. */
export function mediaRootDir(): Directory {
  return new Directory(Paths.document, MEDIA_ROOT);
}

export function releaseDir(releaseId: string): Directory {
  if (!isSafeId(releaseId)) throw new Error(`Invalid release id: ${releaseId}`);
  return new Directory(Paths.document, MEDIA_ROOT, releaseId);
}

/** A File handle for a stored relative path. */
export function mediaFile(relativePath: string): File {
  return new File(Paths.document, relativePath);
}

/** Resolves a relative path from SQLite to a `file://` URI for `expo-image`. */
export function resolveMediaUri(relativePath: string | null | undefined): string | null {
  if (!relativePath) return null;
  return mediaFile(relativePath).uri;
}

export function ensureDirectory(dir: Directory): void {
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
}

function uniqueStamp(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

function releaseShared(object: { release(): void }): void {
  try {
    object.release();
  } catch {
    // Already released by the native side; nothing to free.
  }
}

/**
 * Resizes and re-encodes an image as JPEG into the cache directory and returns the temp file.
 * Never upscales: when the source width is known and smaller than the target, it is kept.
 */
async function renderJpeg(source: PickedImage, preset: Preset): Promise<{ file: File; width: number }> {
  const targetWidth =
    source.width && source.width > 0 ? Math.min(preset.width, Math.round(source.width)) : preset.width;

  const context = ImageManipulator.manipulate(source.uri);
  try {
    const image = await context.resize({ width: targetWidth }).renderAsync();
    try {
      const result = await image.saveAsync({ compress: preset.compress, format: SaveFormat.JPEG });
      return { file: new File(result.uri), width: result.width };
    } finally {
      releaseShared(image);
    }
  } finally {
    releaseShared(context);
  }
}

async function storeJpeg(
  releaseId: string,
  fileName: string,
  source: PickedImage,
  preset: Preset,
): Promise<{ relativePath: string; width: number }> {
  const dir = releaseDir(releaseId);
  ensureDirectory(dir);

  const { file: temp, width } = await renderJpeg(source, preset);
  const destination = new File(dir, fileName);
  if (destination.exists) destination.delete();
  await temp.move(destination);

  return { relativePath: `${MEDIA_ROOT}/${releaseId}/${fileName}`, width };
}

/**
 * Copies a picked front cover into the release folder as a 1200px JPEG (0.85) plus a
 * 360px grid thumbnail (0.78). File names carry a unique stamp so a replaced cover never
 * shows a stale cached image.
 */
export async function saveCoverImage(
  releaseId: string,
  source: PickedImage,
): Promise<{ coverPath: string; thumbPath: string }> {
  const stamp = uniqueStamp();
  const cover = await storeJpeg(releaseId, `cover-${stamp}.jpg`, source, IMAGE_PRESETS.cover);
  try {
    const thumb = await storeJpeg(
      releaseId,
      `thumb-${stamp}.jpg`,
      { uri: mediaFile(cover.relativePath).uri, width: cover.width },
      IMAGE_PRESETS.thumb,
    );
    return { coverPath: cover.relativePath, thumbPath: thumb.relativePath };
  } catch (error) {
    deleteMediaFile(cover.relativePath);
    throw error;
  }
}

/** Copies one picked "More" photo into the release folder as a 1280px JPEG (0.80). */
export async function saveMorePhoto(releaseId: string, source: PickedImage): Promise<string> {
  const { relativePath } = await storeJpeg(
    releaseId,
    `photo-${uniqueStamp()}.jpg`,
    source,
    IMAGE_PRESETS.photo,
  );
  return relativePath;
}

/** Best-effort removal of one stored file. Never throws. */
export function deleteMediaFile(relativePath: string | null | undefined): void {
  if (!relativePath || !isSafeMediaPath(relativePath)) return;
  try {
    const file = mediaFile(relativePath);
    if (file.exists) file.delete();
  } catch (error) {
    console.warn(`Could not delete ${relativePath}`, error);
  }
}

/** Removes `releases/<releaseId>/` and everything in it. Never throws. */
export function deleteReleaseMedia(releaseId: string): void {
  if (!isSafeId(releaseId)) return;
  try {
    const dir = releaseDir(releaseId);
    if (dir.exists) dir.delete();
  } catch (error) {
    console.warn(`Could not delete media for release ${releaseId}`, error);
  }
}

/** Removes the whole `releases/` folder (used by Replace All restore). */
export function deleteAllMedia(): void {
  const dir = mediaRootDir();
  if (dir.exists) dir.delete();
}

function directorySize(dir: Directory): number {
  let total = 0;
  for (const entry of dir.list()) {
    if (entry instanceof Directory) {
      total += directorySize(entry);
    } else {
      total += entry.size ?? 0;
    }
  }
  return total;
}

/** Total bytes used by the `releases/` folder. */
export function getMediaFolderSize(): number {
  const dir = mediaRootDir();
  if (!dir.exists) return 0;
  try {
    return directorySize(dir);
  } catch (error) {
    console.warn('Could not measure media folder', error);
    return 0;
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** exponent;
  return `${value >= 10 || exponent === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[exponent]}`;
}
