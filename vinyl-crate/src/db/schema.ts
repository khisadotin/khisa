export const DATABASE_NAME = 'crate.db';

/** Bump this and append a migration whenever the schema changes. */
export const SCHEMA_VERSION = 1;

export const PRAGMAS_SQL = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
`;

const CREATE_RELEASES_SQL = `
CREATE TABLE IF NOT EXISTS releases (
  id          TEXT PRIMARY KEY NOT NULL,
  format      TEXT NOT NULL CHECK (format IN ('vinyl', 'cd')),
  title       TEXT NOT NULL,
  artist      TEXT NOT NULL,
  year        INTEGER,
  catalog_no  TEXT,
  edition     TEXT,
  condition   TEXT,
  notes       TEXT,
  cover_path  TEXT,
  thumb_path  TEXT,
  created_at  TEXT NOT NULL
);
`;

const CREATE_RELEASE_PHOTOS_SQL = `
CREATE TABLE IF NOT EXISTS release_photos (
  id          TEXT PRIMARY KEY NOT NULL,
  release_id  TEXT NOT NULL REFERENCES releases (id) ON DELETE CASCADE,
  file_path   TEXT NOT NULL,
  sort_order  INTEGER NOT NULL CHECK (sort_order BETWEEN 1 AND 10),
  created_at  TEXT NOT NULL,
  UNIQUE (release_id, sort_order)
);
`;

const CREATE_INDEXES_SQL = `
CREATE INDEX IF NOT EXISTS idx_releases_format ON releases (format);
CREATE INDEX IF NOT EXISTS idx_releases_created_at ON releases (created_at);
CREATE INDEX IF NOT EXISTS idx_releases_dupe ON releases (LOWER(artist), LOWER(title), format);
CREATE INDEX IF NOT EXISTS idx_release_photos_release ON release_photos (release_id, sort_order);
`;

/**
 * Ordered migrations. Index 0 upgrades user_version 0 -> 1, index 1 upgrades 1 -> 2, and so on.
 */
export const MIGRATIONS: readonly string[] = [
  `${CREATE_RELEASES_SQL}\n${CREATE_RELEASE_PHOTOS_SQL}\n${CREATE_INDEXES_SQL}`,
];
