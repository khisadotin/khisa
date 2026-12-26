export type Format = 'vinyl' | 'cd';

export const FORMATS: readonly Format[] = ['vinyl', 'cd'] as const;

export type FormatFilter = 'all' | Format;

export type SortKey = 'recent' | 'artist' | 'title' | 'year';

export const MAX_MORE_PHOTOS = 10;

/** A row of the `releases` table. Paths are relative to the app's document directory. */
export interface Release {
  id: string;
  format: Format;
  title: string;
  artist: string;
  year: number | null;
  catalog_no: string | null;
  edition: string | null;
  condition: string | null;
  notes: string | null;
  cover_path: string | null;
  thumb_path: string | null;
  created_at: string;
}

/** A row of the `release_photos` table. */
export interface ReleasePhoto {
  id: string;
  release_id: string;
  file_path: string;
  sort_order: number;
  created_at: string;
}

export interface ReleaseWithPhotos extends Release {
  photos: ReleasePhoto[];
}

/** Text fields captured by the Add / Edit form. */
export interface ReleaseInput {
  format: Format;
  title: string;
  artist: string;
  year: number | null;
  catalog_no: string | null;
  edition: string | null;
  condition: string | null;
  notes: string | null;
}

/** A picked image before it is copied into app storage. */
export interface PickedImage {
  uri: string;
  width?: number;
  height?: number;
}

export interface ListReleasesOptions {
  format?: FormatFilter;
  search?: string;
  sort?: SortKey;
}

export interface CatalogStats {
  totalReleases: number;
  totalVinyl: number;
  totalCd: number;
  totalPhotos: number;
  mediaBytes: number;
}

export interface BackupCatalog {
  version: 1;
  exportedAt: string;
  releases: Release[];
  release_photos: ReleasePhoto[];
}

export type RestoreMode = 'merge' | 'replace';

export interface RestoreSummary {
  importedReleases: number;
  importedPhotos: number;
  skippedDuplicates: number;
  missingFiles: number;
}

export type BackupPhase =
  | 'reading-catalog'
  | 'collecting-files'
  | 'writing-zip'
  | 'sharing'
  | 'opening-zip'
  | 'validating'
  | 'extracting'
  | 'importing'
  | 'finalizing'
  | 'done';

export interface BackupProgress {
  phase: BackupPhase;
  /** Items finished in the current phase. */
  current: number;
  /** Items in the current phase (0 when the phase has no countable items). */
  total: number;
  label: string;
}

export type ProgressCallback = (progress: BackupProgress) => void;

export interface ExportResult {
  uri: string;
  releases: number;
  photos: number;
  files: number;
  bytes: number;
  shared: boolean;
}
