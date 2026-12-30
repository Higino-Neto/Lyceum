import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSqliteSchemaVersion, needsMigration, runDatabaseMigrations } from "./database-migrations";
import { backupDatabase } from "./infrastructure/database-backup";
import { ensureApplicationSchema, ensureBootstrapSchema, ensurePostMigrationSchema } from "./infrastructure/sqlite-schema";

// Thousands of rows on a real disk: slow when the computer is busy.
vi.setConfig({ testTimeout: 30_000 });

const LOG = "0acede18-1111-4222-8333-444455556666";
let folder: string;
let open: Database.Database[];

beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "lyceum-migration-"));
  open = [];
});
afterEach(() => {
  for (const db of open) db.close();
  fs.rmSync(folder, { recursive: true, force: true });
});

function connect(name: string) {
  const db = new Database(path.join(folder, name));
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  open.push(db);
  return db;
}

/** A library as an old version left it. */
function library(version: 4 | 5 | 6, name = "app.db") {
  const db = connect(name);
  db.exec(fs.readFileSync(path.join(__dirname, "test-fixtures", `schema-v${version}.sql`), "utf8"));
  return db;
}

function addFile(db: Database.Database, values: Record<string, unknown>) {
  const row = { title: "Book", filePath: "/library/book.epub", fileType: "epub", ...values };
  const columns = Object.keys(row);
  return Number(db.prepare(`INSERT INTO documents (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`)
    .run(...Object.values(row)).lastInsertRowid);
}

/** As the app does when it starts. */
function start(db: Database.Database) {
  ensureBootstrapSchema(db);
  runDatabaseMigrations(db, 1);
  ensureApplicationSchema(db);
  runDatabaseMigrations(db);
  ensurePostMigrationSchema(db);
}

type Shape = Array<[table: string, columns: string[]]>;
const shapeOf = (db: Database.Database): Shape =>
  (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND sql NOT LIKE '%VIRTUAL%' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '%_fts%' ORDER BY name")
    .pluck().all() as string[]).map((name) => [name, (db.pragma(`table_info("${name}")`) as Array<{ name: string }>).map((column) => column.name)]);

/** Every value of every column that existed. */
function fingerprint(db: Database.Database, shape: Shape): string {
  const hash = createHash("sha256");
  for (const [table, columns] of shape) {
    hash.update(table);
    for (const row of db.prepare(`SELECT ${columns.map((column) => `"${column}"`).join(", ")} FROM "${table}" ORDER BY rowid`).raw().iterate()) {
      hash.update(JSON.stringify(row));
    }
  }
  return hash.digest("hex");
}

function mixedLibrary(db: Database.Database, count: number) {
  db.transaction(() => {
    for (let index = 0; index < count; index += 1) {
      addFile(db, {
        title: `Book ${index}`, fileHash: `hash-${index}`, filePath: `/library/${index}.epub`, fileType: index % 2 ? "epub" : "pdf",
        bookId: index % 3 === 1 ? `local-${Math.floor(index / 6)}` : null, author: index % 4 ? "Author" : null, rating: index % 11,
        currentPage: index, annotations: "[1]", notes: "ç😀",
      });
    }
  })();
}

/** What people wrote; tables this version did not have yet are left out. */
function writings(db: Database.Database): string[] {
  const at = "2026-01-02T03:04:05.000Z";
  const rows: Record<string, Record<string, string>> = {
    notes: { id: "note-1", title: "Título", body: "Uma nota", createdAt: at, updatedAt: at },
    ll_annotations: { userId: "u", id: "a", documentId: "hash-1", targetType: "word", targetId: "t", chapterId: "c", quote: "trecho", createdAt: at, updatedAt: at },
  };
  const tables = shapeOf(db).map(([table]) => table).filter((table) => table in rows);
  for (const table of tables) {
    const columns = Object.keys(rows[table]!);
    db.prepare(`INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`).run(...Object.values(rows[table]!));
  }
  return tables;
}

describe("migration to library books", () => {
  it.each([4, 5, 6] as const)("keeps every value of a library with schema %i", (version) => {
    const db = library(version);
    mixedLibrary(db, 300);
    if (version === 6) expect(writings(db)).toEqual(["ll_annotations", "notes"]);
    else writings(db);
    // Migration 6 fills these from the documents: an index, and not data of the user.
    const index = version < 6 ? ["authors", "document_authors", "tags", "document_tags"] : [];
    const shape = shapeOf(db).filter(([table]) => !index.includes(table));
    const before = fingerprint(db, shape);
    start(db);
    expect(getSqliteSchemaVersion(db)).toBe(7);
    expect(fingerprint(db, shape)).toBe(before);
    expect(db.prepare("SELECT COUNT(*) FROM library_books").pluck().get()).toBe(250);
    expect(db.pragma("foreign_key_check")).toEqual([]);
    expect(needsMigration(db)).toBe(false);
    start(db);
    expect(fingerprint(db, shape)).toBe(before);
  });

  it("makes one book of the files of a group, and one of each other file", () => {
    const db = library(6);
    addFile(db, { fileHash: "mobi", fileType: "mobi", bookId: LOG, title: "duna_v2", author: "Frank Herbert", rating: 7, readingStatus: "paused" });
    addFile(db, { fileHash: "epub", bookId: LOG, title: "Duna", isbn: "9788576573135", thumbnailPath: "/duna-1.jpg", readingStatus: "read", completedAt: "2026-01-02", isFavorite: 1 });
    addFile(db, { fileHash: "alone", title: "Alone", bookId: null });
    addFile(db, { fileHash: "local", title: "Local", bookId: "local-abc" });
    start(db);
    const books = db.prepare("SELECT * FROM library_books ORDER BY title").all() as Array<Record<string, unknown>>;
    expect(books.map((book) => book.title)).toEqual(["Alone", "Duna", "Local"]);
    expect(books[1]).toMatchObject({
      author: "Frank Herbert", isbn: "9788576573135", thumbnailPath: "/duna-1.jpg", readingStatus: "read", completedAt: "2026-01-02", rating: 7, isFavorite: 1,
    });
    // Only an id of the account is a link to readings.
    expect(db.prepare("SELECT * FROM library_book_logs").all()).toEqual([{ libraryBookId: books[1]!.id, logId: LOG }]);
    const mobi = db.prepare("SELECT * FROM documents WHERE fileHash = 'mobi'").get() as Record<string, string>;
    expect(mobi).toMatchObject({ libraryBookId: books[1]!.id, originalLogIds: JSON.stringify([LOG]), bookId: LOG, title: "duna_v2", detachedFields: '["title"]' });
    expect(JSON.parse(mobi.originalMetadata!)).toMatchObject({ title: "duna_v2", author: "Frank Herbert", isbn: null });
  });

  it("accepts damaged values", () => {
    const db = library(6);
    addFile(db, { title: "", filePath: null, fileType: null, fileHash: null, bookId: "" });
    addFile(db, { fileHash: "a", bookId: "   ", readingStatus: "junk", rating: 99 });
    addFile(db, { fileHash: "b", bookId: "no-prefix", rating: "abc", author: "a\u0000b" });
    addFile(db, { fileHash: "c", bookId: "no-prefix", rating: -3, title: "😀".repeat(5000), createdAt: null });
    start(db);
    expect(db.prepare("SELECT COUNT(*) FROM library_books").pluck().get()).toBe(3);
  });

  it("goes back to how it was when the disk is full, and works the next time", () => {
    const db = library(6);
    mixedLibrary(db, 3000);
    const shape = shapeOf(db);
    const before = fingerprint(db, shape);
    db.pragma(`max_page_count = ${(db.pragma("page_count", { simple: true }) as number) + 20}`);
    expect(() => runDatabaseMigrations(db)).toThrow(/full/);
    expect(getSqliteSchemaVersion(db)).toBe(6);
    expect(shapeOf(db)).toEqual(shape);
    expect(fingerprint(db, shape)).toBe(before);
    db.pragma("max_page_count = 1000000");
    runDatabaseMigrations(db);
    expect(getSqliteSchemaVersion(db)).toBe(7);
  });

  it("survives the computer turning off in the middle", () => {
    const db = library(6);
    mixedLibrary(db, 3000);
    const shape = shapeOf(db);
    const before = fingerprint(db, shape);
    // Small cache: the unfinished changes reach the disk.
    db.pragma("cache_size = 5");
    let calls = 0;
    let written = 0;
    db.function("crash_here", () => {
      calls += 1;
      if (calls === 2500) {
        written = fs.statSync(path.join(folder, "app.db-wal")).size;
        fs.copyFileSync(path.join(folder, "app.db"), path.join(folder, "crash.db"));
        fs.copyFileSync(path.join(folder, "app.db-wal"), path.join(folder, "crash.db-wal"));
      }
      return null;
    });
    db.pragma("wal_checkpoint(TRUNCATE)");
    db.exec("CREATE TEMP TRIGGER crash AFTER UPDATE ON main.documents BEGIN SELECT crash_here(); END");
    runDatabaseMigrations(db);
    expect(calls).toBe(3000);
    expect(written).toBeGreaterThan(100_000);
    const crashed = connect("crash.db");
    expect(crashed.pragma("integrity_check", { simple: true })).toBe("ok");
    expect(getSqliteSchemaVersion(crashed)).toBe(6);
    expect(fingerprint(crashed, shape)).toBe(before);
    start(crashed);
    expect(getSqliteSchemaVersion(crashed)).toBe(7);
  });
});

describe("backup before the migration", () => {
  it("copies what is still in the WAL, and keeps the last three", () => {
    const db = library(6);
    mixedLibrary(db, 50);
    const shape = shapeOf(db);
    const target = path.join(folder, "backups");
    const paths = [1, 2, 3, 4].map(() => backupDatabase(db, target));
    expect(fs.readdirSync(target).sort()).toEqual(paths.slice(1).map((file) => path.basename(file)).sort());
    const copy = new Database(paths[3]!, { readonly: true });
    open.push(copy);
    expect(fingerprint(copy, shape)).toBe(fingerprint(db, shape));
    expect(getSqliteSchemaVersion(copy)).toBe(6);
  });

  it("throws, changing nothing, when it cannot be written", () => {
    const db = library(6);
    addFile(db, { fileHash: "a" });
    const blocked = path.join(folder, "blocked");
    fs.writeFileSync(blocked, "a file, not a folder");
    expect(() => backupDatabase(db, blocked)).toThrow();
    expect(getSqliteSchemaVersion(db)).toBe(6);
  });

  it("is not needed by a new library", () => {
    const db = connect("new.db");
    expect(needsMigration(db)).toBe(false);
    start(db);
    expect(needsMigration(db)).toBe(false);
  });
});
