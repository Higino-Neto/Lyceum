import type Database from "better-sqlite3";
import { ensureCatalogSchema, ensureNotesSchema } from "./infrastructure/sqlite-schema";
import { indexAllDocuments } from "./infrastructure/sqlite-catalog-index";
import { getTableColumns, quoteIdentifier } from "./infrastructure/sqlite-columns";
import { migrateToLibraryBooks } from "./infrastructure/sqlite-library-books";

export const CURRENT_SQLITE_SCHEMA_VERSION = 7;

/** The database was migrated by a newer Lyceum; this build cannot open it. */
export class NewerSchemaError extends Error {
  constructor(readonly schemaVersion: number, readonly supportedVersion: number) {
    super(`SQLite schema version ${schemaVersion} is newer than supported version ${supportedVersion}`);
    this.name = "NewerSchemaError";
  }
}

type SqliteDatabase = Database.Database;

interface Migration {
  version: number;
  name: string;
  up(database: SqliteDatabase): void;
}

function tableExists(database: SqliteDatabase, tableName: string): boolean {
  return Boolean(database.prepare(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
  ).get(tableName));
}

function addColumnIfMissing(
  database: SqliteDatabase,
  tableName: string,
  columnName: string,
  definition: string,
): void {
  if (!tableExists(database, tableName)) {
    throw new Error(`Cannot migrate missing SQLite table: ${tableName}`);
  }
  if (getTableColumns(database, tableName).includes(columnName)) return;
  database.exec(
    `ALTER TABLE ${quoteIdentifier(tableName)} ADD COLUMN ${quoteIdentifier(columnName)} ${definition}`,
  );
}

interface LegacyConceptRow {
  id: string;
  bookId: string;
  title: string;
  note: string | null;
  excerpt: string | null;
  highlightJson: string | null;
  page: number;
  createdAt: string | null;
  updatedAt: string | null;
}

interface LegacyRect {
  page: number;
  left: number;
  top: number;
  width: number;
  height: number;
}

function legacyRects(highlightJson: string | null): LegacyRect[] {
  if (!highlightJson) return [];
  try {
    const parsed = JSON.parse(highlightJson) as { rects?: unknown };
    return (Array.isArray(parsed?.rects) ? parsed.rects : []).filter((rect): rect is LegacyRect => {
      const item = rect as Partial<LegacyRect>;
      return [item.page, item.left, item.top, item.width, item.height]
        .every((value) => typeof value === "number" && Number.isFinite(value));
    });
  } catch {
    return [];
  }
}

/** SQLite CURRENT_TIMESTAMP ("YYYY-MM-DD HH:MM:SS", UTC) as ISO-8601. */
function legacyTimestamp(value: string | null): string {
  if (!value) return new Date().toISOString();
  return value.includes("T") ? value : `${value.replace(" ", "T")}Z`;
}

/**
 * Key Concepts (PDF-only, one passage each) become notes with one anchor;
 * ids are kept so concept relations become note links unchanged. The legacy
 * tables stay in place, untouched, as a safety net.
 */
function migrateKeyConceptsToNotes(database: SqliteDatabase): void {
  if (!tableExists(database, "key_concepts")) return;
  const concepts = database.prepare("SELECT * FROM key_concepts").all() as LegacyConceptRow[];
  if (concepts.length === 0) return;

  const hasDocuments = tableExists(database, "documents");
  const documentColumns = hasDocuments ? getTableColumns(database, "documents") : [];
  const documentFor = hasDocuments
    ? database.prepare(
      `SELECT title, filePath, numPages${documentColumns.includes("fileType") ? ", fileType" : ", NULL AS fileType"} FROM documents WHERE fileHash = ?`,
    )
    : null;
  const insertSource = database.prepare(`
    INSERT OR IGNORE INTO note_sources (key, kind, title, fileType, filePath, url, updatedAt)
    VALUES (?, 'book', ?, ?, ?, NULL, ?)
  `);
  const insertNote = database.prepare(`
    INSERT OR IGNORE INTO notes (id, sourceKey, title, body, color, tags, createdAt, updatedAt)
    VALUES (?, ?, ?, ?, 'yellow', '[]', ?, ?)
  `);
  const insertAnchor = database.prepare(`
    INSERT OR IGNORE INTO note_anchors (id, noteId, sourceKey, locator, excerpt, position, page, chapter, createdAt)
    VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)
  `);

  for (const concept of concepts) {
    const document = documentFor?.get(concept.bookId) as
      | { title: string; filePath: string | null; numPages: number | null; fileType: string | null }
      | undefined;
    const createdAt = legacyTimestamp(concept.createdAt);
    const updatedAt = legacyTimestamp(concept.updatedAt ?? concept.createdAt);
    const fileType = document?.fileType === "epub" ? "epub" : "pdf";
    insertSource.run(concept.bookId, document?.title || concept.bookId, fileType, document?.filePath ?? null, updatedAt);
    insertNote.run(concept.id, concept.bookId, concept.title, concept.note ?? "", createdAt, updatedAt);
    const rects = legacyRects(concept.highlightJson);
    const page = Math.max(1, Math.round(concept.page));
    const totalPages = Math.max(document?.numPages ?? 0, page);
    const top = rects[0]?.top ?? 0;
    insertAnchor.run(
      `anchor-${concept.id}`,
      concept.id,
      concept.bookId,
      JSON.stringify({ format: "pdf", page, rects }),
      concept.excerpt,
      Math.min(1, Math.max(0, (page - 1 + Math.min(1, Math.max(0, top))) / totalPages)),
      page,
      createdAt,
    );
  }

  if (tableExists(database, "concept_relations")) {
    database.exec(`
      INSERT OR IGNORE INTO note_links (noteAId, noteBId, createdAt)
      SELECT conceptAId, conceptBId, COALESCE(createdAt, CURRENT_TIMESTAMP)
      FROM concept_relations
      WHERE conceptAId IN (SELECT id FROM notes) AND conceptBId IN (SELECT id FROM notes)
    `);
  }
}

const documentColumns: Array<[string, string]> = [
  ["isSynced", "INTEGER DEFAULT 0"],
  ["category", "TEXT"],
  ["isFavorite", "INTEGER DEFAULT 0"],
  ["rating", "REAL DEFAULT 0"],
  ["notes", "TEXT"],
  ["author", "TEXT"],
  ["description", "TEXT"],
  ["isbn", "TEXT"],
  ["publisher", "TEXT"],
  ["publishDate", "TEXT"],
  ["language", "TEXT"],
  ["identifier", "TEXT"],
  ["asin", "TEXT"],
  ["subject", "TEXT"],
  ["series", "TEXT"],
  ["seriesIndex", "TEXT"],
  ["authorSort", "TEXT"],
  ["titleSort", "TEXT"],
  ["fileSize", "INTEGER DEFAULT 0"],
  ["processingStatus", "TEXT DEFAULT 'pending'"],
  ["bookId", "TEXT"],
  ["fileType", "TEXT DEFAULT 'pdf'"],
  ["fileName", "TEXT"],
  ["folderPath", "TEXT"],
  ["fileMtime", "INTEGER"],
  ["importedAt", "TEXT"],
  ["updatedAt", "TEXT"],
  ["readingStatus", "TEXT"],
  ["completedAt", "TEXT"],
];

const migrations: Migration[] = [
  {
    version: 1,
    name: "documents-and-categories",
    up(database) {
      for (const [column, definition] of documentColumns) {
        addColumnIfMissing(database, "documents", column, definition);
      }
      addColumnIfMissing(database, "categories", "color", "TEXT NOT NULL DEFAULT '#6b7280'");
      addColumnIfMissing(database, "categories", "createdAt", "TEXT");
    },
  },
  {
    version: 2,
    name: "reading-status-and-watch-folders",
    up(database) {
      const readingStatusColumns: Array<[string, string]> = [
        ["description", "TEXT"],
        ["isbn", "TEXT"],
        ["publisher", "TEXT"],
        ["publishDate", "TEXT"],
        ["subject", "TEXT"],
        ["isPrimary", "INTEGER NOT NULL DEFAULT 0"],
        ["manualBasePage", "INTEGER NOT NULL DEFAULT 0"],
        ["notePath", "TEXT"],
        ["notesMarkdown", "TEXT"],
        ["rating", "INTEGER NOT NULL DEFAULT 0"],
      ];
      for (const [column, definition] of readingStatusColumns) {
        addColumnIfMissing(database, "reading_status_items", column, definition);
      }
      addColumnIfMissing(database, "watch_folders", "type", "TEXT NOT NULL DEFAULT 'watch'");
    },
  },
  {
    version: 3,
    name: "key-concepts-and-relations",
    up(database) {
      database.exec(`
        CREATE TABLE IF NOT EXISTS key_concepts (
          id TEXT PRIMARY KEY,
          bookId TEXT NOT NULL,
          title TEXT NOT NULL,
          note TEXT,
          excerpt TEXT,
          locatorJson TEXT,
          highlightJson TEXT,
          page INTEGER NOT NULL CHECK (page >= 1),
          createdAt TEXT DEFAULT CURRENT_TIMESTAMP,
          updatedAt TEXT DEFAULT CURRENT_TIMESTAMP
        )
      `);

      database.exec(`
        CREATE TABLE IF NOT EXISTS concept_relations (
          bookId TEXT NOT NULL,
          conceptAId TEXT NOT NULL,
          conceptBId TEXT NOT NULL,
          createdAt TEXT DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (conceptAId, conceptBId),
          CHECK (conceptAId <> conceptBId),
          CHECK (conceptAId < conceptBId),
          FOREIGN KEY (conceptAId) REFERENCES key_concepts(id) ON DELETE CASCADE,
          FOREIGN KEY (conceptBId) REFERENCES key_concepts(id) ON DELETE CASCADE
        )
      `);

      database.exec(`CREATE INDEX IF NOT EXISTS idx_key_concepts_book ON key_concepts(bookId, updatedAt DESC)`);
      database.exec(`CREATE INDEX IF NOT EXISTS idx_key_concepts_book_page ON key_concepts(bookId, page, title COLLATE NOCASE)`);
      database.exec(`CREATE INDEX IF NOT EXISTS idx_key_concepts_title ON key_concepts(bookId, title COLLATE NOCASE)`);
      database.exec(`CREATE INDEX IF NOT EXISTS idx_concept_relations_book ON concept_relations(bookId)`);
      database.exec(`CREATE INDEX IF NOT EXISTS idx_concept_relations_a ON concept_relations(conceptAId)`);
      database.exec(`CREATE INDEX IF NOT EXISTS idx_concept_relations_b ON concept_relations(conceptBId)`);
    },
  },
  {
    version: 4,
    name: "key-concept-selection-locators",
    up(database) {
      addColumnIfMissing(database, "key_concepts", "excerpt", "TEXT");
      addColumnIfMissing(database, "key_concepts", "locatorJson", "TEXT");
      addColumnIfMissing(database, "key_concepts", "highlightJson", "TEXT");
    },
  },
  {
    version: 5,
    name: "reader-notes-from-key-concepts",
    up(database) {
      ensureNotesSchema(database);
      migrateKeyConceptsToNotes(database);
    },
  },
  {
    version: 6,
    name: "catalog-tags-authors",
    up(database) {
      for (const [column, definition] of [
        ["subtitle", "TEXT"],
        ["translator", "TEXT"],
        ["mainSubject", "TEXT"],
        // Its name in the language of the user, as the file carries it.
        ["mainSubjectLabel", "TEXT"],
        // 1: the library has changes the file does not have yet.
        ["metadataPending", "INTEGER NOT NULL DEFAULT 0"],
        // What the file itself said the last time it was read or written (JSON).
        ["embeddedMetadata", "TEXT"],
      ]) addColumnIfMissing(database, "documents", column!, definition!);
      ensureCatalogSchema(database);
      indexAllDocuments(database);
    },
  },
  {
    version: 7,
    name: "library-books",
    up: migrateToLibraryBooks,
  },
];

export function getSqliteSchemaVersion(database: SqliteDatabase): number {
  return database.pragma("user_version", { simple: true }) as number;
}

/** An existing library that the migrations are about to change. */
export function needsMigration(database: SqliteDatabase): boolean {
  return tableExists(database, "documents") && getSqliteSchemaVersion(database) < CURRENT_SQLITE_SCHEMA_VERSION;
}

export function runDatabaseMigrations(
  database: SqliteDatabase,
  targetVersion = CURRENT_SQLITE_SCHEMA_VERSION,
  onApplied?: (migration: Pick<Migration, "version" | "name">) => void,
): number {
  const initialVersion = getSqliteSchemaVersion(database);
  if (initialVersion > CURRENT_SQLITE_SCHEMA_VERSION) {
    throw new NewerSchemaError(initialVersion, CURRENT_SQLITE_SCHEMA_VERSION);
  }
  if (targetVersion < 0 || targetVersion > CURRENT_SQLITE_SCHEMA_VERSION) {
    throw new Error(`Invalid SQLite migration target: ${targetVersion}`);
  }
  if (targetVersion <= initialVersion) return initialVersion;

  for (const migration of migrations) {
    const currentVersion = getSqliteSchemaVersion(database);
    if (migration.version <= currentVersion || migration.version > targetVersion) continue;
    database.transaction(() => {
      migration.up(database);
      database.pragma(`user_version = ${migration.version}`);
    })();
    onApplied?.({ version: migration.version, name: migration.name });
  }

  return getSqliteSchemaVersion(database);
}
