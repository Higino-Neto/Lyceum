import { migrateMobileState } from "../storage";
import type { MobileBook, MobileCollection, MobileLibraryFolder, MobileLibraryState, MobileSourceFolder } from "../types";
import { MOBILE_SCHEMA } from "./schema";
import type { SqlDriver, SqlStatement } from "./sqlDriver";

export interface LibraryCounts {
  books: number;
  folders: number;
  sourceFolders: number;
  collections: number;
}

const META_STATE = "library_state";
export const META_MIGRATED_AT = "legacy_migrated_at";
export const META_BACKUP_PATH = "legacy_backup_path";

interface DataRow {
  id: string;
  data: string;
}

function bookStatement(book: MobileBook): SqlStatement {
  return {
    sql: `INSERT OR REPLACE INTO books (id, title, file_type, folder_id, source_folder_id, content_hash, last_opened_at, imported_at, data)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    params: [
      book.id,
      book.title,
      book.fileType,
      book.folderId ?? null,
      book.sourceFolderId ?? null,
      book.contentHash ?? null,
      book.lastOpenedAt ?? null,
      book.importedAt ?? null,
      JSON.stringify(book),
    ],
  };
}

const recordTables = {
  folders: "folders",
  sourceFolders: "source_folders",
  collections: "collections",
} as const;

function recordStatement(table: string, record: { id: string }): SqlStatement {
  return { sql: `INSERT OR REPLACE INTO ${table} (id, data) VALUES (?, ?)`, params: [record.id, JSON.stringify(record)] };
}

function deleteStatement(table: string, id: string): SqlStatement {
  return { sql: `DELETE FROM ${table} WHERE id = ?`, params: [id] };
}

function metaValue(state: MobileLibraryState) {
  return JSON.stringify({
    schemaVersion: state.schemaVersion,
    categories: state.categories,
    selectedBookId: state.selectedBookId ?? null,
    selectedFolderId: state.selectedFolderId ?? null,
  });
}

function diffRecords<T extends { id: string }>(
  table: string,
  previous: T[] | undefined,
  next: T[] | undefined,
  toStatement: (record: T) => SqlStatement,
): SqlStatement[] {
  const statements: SqlStatement[] = [];
  const before = new Map((previous ?? []).map((record) => [record.id, record]));
  const nextIds = new Set<string>();
  for (const record of next ?? []) {
    nextIds.add(record.id);
    // Updates are immutable, so an untouched record keeps its identity.
    if (before.get(record.id) !== record) statements.push(toStatement(record));
  }
  for (const id of before.keys()) if (!nextIds.has(id)) statements.push(deleteStatement(table, id));
  return statements;
}

/**
 * Statements that turn the stored `previous` state into `next`: only the
 * records that changed (by reference) are written, so turning a page writes
 * one row instead of the whole library.
 */
export function diffLibraryStatements(previous: MobileLibraryState | null, next: MobileLibraryState): SqlStatement[] {
  const statements = [
    ...diffRecords("books", previous?.books, next.books, bookStatement),
    ...diffRecords<MobileLibraryFolder>(recordTables.folders, previous?.folders, next.folders, (record) => recordStatement(recordTables.folders, record)),
    ...diffRecords<MobileSourceFolder>(recordTables.sourceFolders, previous?.sourceFolders, next.sourceFolders, (record) => recordStatement(recordTables.sourceFolders, record)),
    ...diffRecords<MobileCollection>(recordTables.collections, previous?.collections, next.collections, (record) => recordStatement(recordTables.collections, record)),
  ];
  const meta = metaValue(next);
  if (!previous || metaValue(previous) !== meta) {
    statements.push({ sql: "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", params: [META_STATE, meta] });
  }
  return statements;
}

function parseRows<T>(rows: DataRow[]): T[] {
  const records: T[] = [];
  for (const row of rows) {
    try {
      records.push(JSON.parse(row.data) as T);
    } catch {
      console.warn("[mobile-db] skipped unreadable row", row.id);
    }
  }
  return records;
}

export class LibraryRepository {
  private constructor(private readonly driver: SqlDriver) {}

  static async open(driver: SqlDriver) {
    await driver.execute(MOBILE_SCHEMA);
    return new LibraryRepository(driver);
  }

  get sql() {
    return this.driver;
  }

  async getMeta(key: string): Promise<string | null> {
    const rows = await this.driver.query<{ value: string | null }>("SELECT value FROM meta WHERE key = ?", [key]);
    return rows[0]?.value ?? null;
  }

  async setMeta(key: string, value: string | null) {
    await this.driver.transaction([
      value === null
        ? { sql: "DELETE FROM meta WHERE key = ?", params: [key] }
        : { sql: "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", params: [key, value] },
    ]);
  }

  async load(): Promise<MobileLibraryState> {
    const [books, folders, sourceFolders, collections, meta] = await Promise.all([
      this.driver.query<DataRow>("SELECT id, data FROM books"),
      this.driver.query<DataRow>("SELECT id, data FROM folders"),
      this.driver.query<DataRow>("SELECT id, data FROM source_folders"),
      this.driver.query<DataRow>("SELECT id, data FROM collections"),
      this.getMeta(META_STATE),
    ]);
    let extra: Partial<MobileLibraryState> = {};
    try {
      const parsed = meta ? JSON.parse(meta) as Record<string, unknown> : {};
      extra = {
        categories: Array.isArray(parsed.categories) ? parsed.categories as string[] : undefined,
        selectedBookId: typeof parsed.selectedBookId === "string" ? parsed.selectedBookId : undefined,
        selectedFolderId: typeof parsed.selectedFolderId === "string" ? parsed.selectedFolderId : undefined,
      };
    } catch {
      /* defaults below */
    }
    return migrateMobileState({
      books: parseRows<MobileBook>(books),
      folders: parseRows<MobileLibraryFolder>(folders),
      sourceFolders: parseRows<MobileSourceFolder>(sourceFolders),
      collections: parseRows<MobileCollection>(collections),
      ...extra,
    });
  }

  async apply(statements: SqlStatement[]) {
    if (statements.length) await this.driver.transaction(statements);
  }

  /** Replaces every library record in one transaction (migration, restore). */
  async replaceAll(state: MobileLibraryState) {
    await this.driver.transaction([
      { sql: "DELETE FROM books" },
      { sql: "DELETE FROM folders" },
      { sql: "DELETE FROM source_folders" },
      { sql: "DELETE FROM collections" },
      ...diffLibraryStatements(null, state),
    ]);
  }

  async counts(): Promise<LibraryCounts> {
    const count = async (table: string) => Number((await this.driver.query<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`))[0]?.n ?? 0);
    return {
      books: await count("books"),
      folders: await count("folders"),
      sourceFolders: await count("source_folders"),
      collections: await count("collections"),
    };
  }
}

export function countLibrary(state: MobileLibraryState): LibraryCounts {
  return {
    books: state.books.length,
    folders: state.folders.length,
    sourceFolders: state.sourceFolders.length,
    collections: state.collections?.length ?? 0,
  };
}
