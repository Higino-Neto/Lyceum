import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { SHARED_BOOK_FIELDS } from "../../src/core/library/library-books";

/**
 * Every file belongs to a book, even when it is the only one. The book holds
 * what its files share; a file keeps what it said before it was grouped.
 *
 * This migration only adds: no table, column or value that already existed is
 * changed, so the old `documents.bookId` stays as it was.
 */

/** What a file gets back when it leaves the book. */
export const ORIGINAL_FIELDS = [...SHARED_BOOK_FIELDS, "identifier"] as const;
/** When the files disagree, the most advanced status is the one of the book. */
export const STATUS_ORDER: readonly string[] = ["read", "reading", "paused", "want_to_read", "not_a_book", "unknown"];
/** `bookId` is the id of a logged book in the account, or an id made on this computer ("local-…"). */
const LOGGED_BOOK_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Row = Record<string, unknown> & { id: number };

export const filled = (value: unknown) => value !== null && value !== undefined && String(value).trim() !== "";
const firstOf = (files: readonly Row[], column: string) => files.map((file) => file[column]).filter(filled).map(String).sort()[0] ?? null;

/** The file the library shows for a book, by the same rule as the library. */
export function mainFile<T extends Record<string, unknown>>(files: readonly T[]): T {
  const readable = (file: T) => file.fileType === "epub" || file.fileType === "pdf";
  return files.find((file) => file.thumbnailPath && readable(file)) ?? files.find(readable) ?? files.find((file) => file.thumbnailPath) ?? files[0]!;
}

function createTables(db: Database.Database): void {
  db.exec(`
    CREATE TABLE library_books (
      id TEXT PRIMARY KEY,
      ${SHARED_BOOK_FIELDS.map((field) => `${field} TEXT`).join(",\n      ")},
      readingStatus TEXT,
      completedAt TEXT,
      rating REAL NOT NULL DEFAULT 0,
      isFavorite INTEGER NOT NULL DEFAULT 0,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );
    -- Logged books of the account whose readings count for this book.
    CREATE TABLE library_book_logs (
      libraryBookId TEXT NOT NULL REFERENCES library_books(id) ON DELETE CASCADE,
      logId TEXT NOT NULL,
      PRIMARY KEY (libraryBookId, logId)
    );
    -- Files that disappeared, to go back to their book if they return.
    CREATE TABLE library_departed_files (
      fileHash TEXT PRIMARY KEY,
      libraryBookId TEXT NOT NULL REFERENCES library_books(id) ON DELETE CASCADE,
      snapshot TEXT NOT NULL,
      leftAt TEXT NOT NULL
    );
    -- Files the user said are not the same book. By id: the hash changes. A file
    -- that disappears and returns has the same id, so nothing is erased with it.
    CREATE TABLE library_distinct_files (
      documentAId INTEGER NOT NULL,
      documentBId INTEGER NOT NULL,
      PRIMARY KEY (documentAId, documentBId),
      CHECK (documentAId < documentBId)
    );
    ALTER TABLE documents ADD COLUMN libraryBookId TEXT;
    ALTER TABLE documents ADD COLUMN originalMetadata TEXT;
    ALTER TABLE documents ADD COLUMN originalLogIds TEXT NOT NULL DEFAULT '[]';
    ALTER TABLE documents ADD COLUMN detachedFields TEXT NOT NULL DEFAULT '[]';
    CREATE INDEX idx_documents_library_book ON documents(libraryBookId);
  `);
}

export function migrateToLibraryBooks(db: Database.Database): void {
  createTables(db);
  const documents = db.prepare<[], Row>("SELECT * FROM documents ORDER BY id").all();
  const groups = new Map<string, Row[]>();
  for (const document of documents) {
    const key = filled(document.bookId) ? `book:${String(document.bookId)}` : `file:${document.id}`;
    const files = groups.get(key);
    if (files) files.push(document);
    else groups.set(key, [document]);
  }

  const columns = ["id", ...SHARED_BOOK_FIELDS, "readingStatus", "completedAt", "rating", "isFavorite", "createdAt", "updatedAt"];
  const insertBook = db.prepare(`INSERT INTO library_books (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`);
  const insertLog = db.prepare("INSERT INTO library_book_logs (libraryBookId, logId) VALUES (?, ?)");
  const updateFile = db.prepare("UPDATE documents SET libraryBookId = ?, originalMetadata = ?, originalLogIds = ?, detachedFields = ? WHERE id = ?");
  const now = new Date().toISOString();

  for (const files of groups.values()) {
    const id = randomUUID();
    const main = mainFile(files);
    const shared = SHARED_BOOK_FIELDS.map((field) => {
      const source = filled(main[field]) ? main : files.find((file) => filled(file[field]));
      return source ? String(source[field]) : null;
    });
    const statuses = new Set(files.map((file) => file.readingStatus));
    const status = STATUS_ORDER.find((candidate) => statuses.has(candidate)) ?? null;
    const oldId = String(files[0]!.bookId ?? "");
    const logId = LOGGED_BOOK_ID.test(oldId) ? oldId : null;
    insertBook.run(
      id, ...shared, status, status === "read" ? firstOf(files, "completedAt") : null,
      Math.max(0, ...files.map((file) => Number(file.rating) || 0)),
      files.some((file) => Number(file.isFavorite) === 1) ? 1 : 0,
      firstOf(files, "createdAt") ?? now, now,
    );
    if (logId) insertLog.run(id, logId);
    for (const file of files) {
      // What a file already said differently from the others goes on being only its own.
      const detached = SHARED_BOOK_FIELDS.filter((field, index) => filled(file[field]) && String(file[field]) !== shared[index]);
      updateFile.run(
        id, JSON.stringify(Object.fromEntries(ORIGINAL_FIELDS.map((field) => [field, file[field] ?? null]))),
        JSON.stringify(logId ? [logId] : []), JSON.stringify(detached), file.id,
      );
    }
  }
  verifyLibraryBooks(db, documents.length, groups.size);
}

/** Runs inside the migration: a wrong result throws, and everything goes back to how it was. */
function verifyLibraryBooks(db: Database.Database, files: number, books: number): void {
  const count = (sql: string) => db.prepare(sql).pluck().get() as number;
  const problems = [
    count("SELECT COUNT(*) FROM documents") !== files && "files are missing",
    count("SELECT COUNT(*) FROM library_books") !== books && "unexpected number of books",
    count("SELECT COUNT(*) FROM documents d LEFT JOIN library_books b ON b.id = d.libraryBookId WHERE b.id IS NULL") > 0 && "files without a book",
    count("SELECT COUNT(*) FROM library_books b WHERE NOT EXISTS (SELECT 1 FROM documents d WHERE d.libraryBookId = b.id)") > 0 && "books without files",
    count("SELECT COUNT(*) FROM (SELECT 1 FROM documents WHERE TRIM(bookId) <> '' GROUP BY bookId HAVING COUNT(DISTINCT libraryBookId) <> 1)") > 0 && "a group was split",
    count(`SELECT COUNT(*) FROM documents d JOIN json_each(d.originalLogIds) o
      WHERE NOT EXISTS (SELECT 1 FROM library_book_logs l WHERE l.libraryBookId = d.libraryBookId AND l.logId = o.value)`) > 0 && "readings lost their book",
  ].filter(Boolean);
  if (problems.length > 0) throw new Error(`Library books migration check failed: ${problems.join(", ")}`);
}
