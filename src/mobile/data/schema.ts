/**
 * Mobile local database (Lyceum Mobile 3.0). Records are stored one row per
 * entity: indexed columns for what the app filters and sorts on, plus the full
 * record as JSON so new optional fields never need a schema change.
 */
export const MOBILE_DB_NAME = "lyceum_mobile";
export const MOBILE_DB_VERSION = 1;

export const MOBILE_SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY NOT NULL, value TEXT);
CREATE TABLE IF NOT EXISTS books (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL,
  file_type TEXT NOT NULL,
  folder_id TEXT,
  source_folder_id TEXT,
  content_hash TEXT,
  last_opened_at TEXT,
  imported_at TEXT,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS books_last_opened ON books (last_opened_at);
CREATE INDEX IF NOT EXISTS books_hash ON books (content_hash);
CREATE INDEX IF NOT EXISTS books_source ON books (source_folder_id);
CREATE TABLE IF NOT EXISTS folders (id TEXT PRIMARY KEY NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS source_folders (id TEXT PRIMARY KEY NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS collections (id TEXT PRIMARY KEY NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY NOT NULL,
  book_id TEXT,
  started_at TEXT NOT NULL,
  ended_at TEXT NOT NULL,
  reading_date TEXT NOT NULL,
  pages INTEGER NOT NULL,
  active_seconds INTEGER NOT NULL,
  sync_state TEXT NOT NULL,
  remote_id TEXT,
  deleted INTEGER NOT NULL DEFAULT 0,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_date ON sessions (reading_date);
CREATE INDEX IF NOT EXISTS sessions_sync ON sessions (sync_state);
`;
