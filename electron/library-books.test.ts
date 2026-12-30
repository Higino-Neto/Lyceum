import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runDatabaseMigrations } from "./database-migrations";
import { createSqliteDocumentMetadataRepository } from "./infrastructure/sqlite-document-metadata-repository";
import { createSqliteDocumentQueryRepository } from "./infrastructure/sqlite-document-query";
import { createSqliteDocumentSearchIndex } from "./infrastructure/sqlite-document-search-index";
import { createSqliteLibraryBookRepository, type LibraryBookRepository } from "./infrastructure/sqlite-library-book-repository";
import { ensureApplicationSchema, ensureBootstrapSchema, ensurePostMigrationSchema } from "./infrastructure/sqlite-schema";

let db: Database.Database;
let books: LibraryBookRepository;

beforeEach(() => {
  db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  ensureBootstrapSchema(db);
  runDatabaseMigrations(db, 1);
  ensureApplicationSchema(db);
  runDatabaseMigrations(db);
  ensurePostMigrationSchema(db);
  books = createSqliteLibraryBookRepository(db, createSqliteDocumentSearchIndex(db));
});
afterEach(() => { db.close(); });

const add = (fileHash: string, fields: Record<string, unknown> = {}) => {
  const row: Record<string, unknown> = { fileHash, title: fileHash, filePath: `/library/${fileHash}.epub`, fileType: "epub", ...fields };
  const names = Object.keys(row);
  const id = Number(db.prepare(`INSERT INTO documents (${names.join(",")}) VALUES (${names.map(() => "?").join(",")})`).run(...Object.values(row)).lastInsertRowid);
  books.adopt(id);
  return id;
};
const find = (hash: string) => createSqliteDocumentQueryRepository(db, "/library").byHash(hash)!;
/** Everything there is about books, to see that something was taken back whole. */
const snapshot = () => JSON.stringify([
  db.prepare("SELECT * FROM documents ORDER BY id").all().map((row) => ({ ...row as object, updatedAt: null })),
  db.prepare("SELECT * FROM library_books ORDER BY id").all().map((row) => ({ ...row as object, updatedAt: null })),
  db.prepare("SELECT * FROM library_book_logs ORDER BY libraryBookId, logId").all(),
  db.prepare("SELECT * FROM library_distinct_files ORDER BY documentAId, documentBId").all(),
]);

it("keeps to one file what another program changed in it", () => {
  add("a", { title: "Cosmos", publisher: "Old" });
  add("b", { title: "Cosmos" });
  const metadata = createSqliteDocumentMetadataRepository(db, books);
  books.join([{ fileHashes: ["a", "b"] }]);
  metadata.updateMetadata("b", { publisher: "New" });
  expect([find("a").publisher, find("b").publisher]).toEqual(["Old", "New"]);
  books.separate(["b"]);
  metadata.updateMetadata("a", { publisher: "Newer" });
  expect(find("a").publisher).toBe("Newer");
});

describe("joining", () => {
  it("fills what is empty, keeps the best status and score, and sums the reading logs", () => {
    add("a", { title: "Cosmos", author: "Carl Sagan", readingStatus: "want_to_read" });
    add("b", { title: "cosmos_scan", publisher: "Random House", rating: 8, readingStatus: "read", completedAt: "2026-01-02", currentPage: 40 });
    books.linkLog("a", "log-a");
    books.linkLog("b", "log-b");
    books.join([{ fileHashes: ["a", "b"] }]);
    for (const hash of ["a", "b"]) {
      expect(find(hash)).toMatchObject({ title: "Cosmos", author: "Carl Sagan", publisher: "Random House", rating: 8, readingStatus: "read", bookFiles: 2 });
      expect(find(hash).logIds!.sort()).toEqual(["log-a", "log-b"]);
    }
    expect(find("a").libraryBookId).toBe(find("b").libraryBookId);
    expect([find("a").filePath, find("b").filePath, find("b").currentPage]).toEqual(["/library/a.epub", "/library/b.epub", 40]);
  });

  it("uses what was chosen, and an empty choice too", () => {
    add("a", { title: "A", author: "Wrong" });
    add("b", { title: "B" });
    books.join([{ fileHashes: ["a", "b"], patch: { title: "Chosen", author: "", rating: 6 }, thumbnailPath: "/covers/c.webp" }]);
    expect(find("b")).toMatchObject({ title: "Chosen", rating: 6, thumbnailPath: "/covers/c.webp" });
    expect(find("a").author || "").toBe("");
  });

  it("joins each group on its own and takes all of them back at once", () => {
    for (const hash of ["a", "b", "c", "d"]) add(hash, { author: `by ${hash}` });
    books.linkLog("b", "log");
    books.setDistinct([["a", "b"]], true);
    const before = snapshot();
    const result = books.join([{ fileHashes: ["a", "b"] }, { fileHashes: ["a", "missing"] }, { fileHashes: ["c", "d"] }, { fileHashes: ["c", "d"] }]);
    expect(result.joined).toHaveLength(2);
    expect(result.failed).toEqual([{ index: 1, reason: "missing" }, { index: 3, reason: "single" }]);
    expect(books.distinctPairs()).toEqual([]);
    expect(books.undo(result.undoId!)).toBe(true);
    expect(snapshot()).toBe(before);
    expect(books.undo(result.undoId!)).toBe(false);
  });

  it("does not take back a join whose book changed files since", () => {
    for (const hash of ["a", "b", "c"]) add(hash);
    const first = books.join([{ fileHashes: ["a", "b"] }]);
    books.join([{ fileHashes: ["a", "c"] }]);
    expect(books.undo(first.undoId!)).toBe(false);
    expect(find("a").bookFiles).toBe(3);
  });
});

describe("separating", () => {
  it("gives back the original metadata and log, also after the book was edited", () => {
    const a = add("a", { title: "One", author: "Ana" });
    const b = add("b", { title: "Two", author: "Beto", rating: 4 });
    books.linkLog("b", "log-b");
    books.join([{ fileHashes: ["a", "b"] }]);
    books.save([{ fileHash: "a", patch: { title: "Edited", publisher: "P" }, scope: "book" }]);
    books.setStatus("a", "reading");
    const joined = snapshot();
    const { undoId, count } = books.separate(["b"]);
    expect(count).toBe(1);
    expect(find("b")).toMatchObject({ title: "Two", author: "Beto", readingStatus: "reading", rating: 4, bookFiles: 1, logIds: ["log-b"] });
    expect(find("a")).toMatchObject({ title: "Edited", bookFiles: 1, logIds: [] });
    expect(books.distinctPairs()).toEqual([[a, b]]);
    expect(books.undo(undoId!)).toBe(true);
    expect(snapshot()).toBe(joined);
  });

  it("separates all the files and loses none of the logs", () => {
    for (const hash of ["a", "b", "c"]) add(hash);
    books.linkLog("a", "log-a");
    books.join([{ fileHashes: ["a", "b", "c"] }]);
    books.linkLog("c", "log-of-the-book");
    books.separate(["a", "b", "c"]);
    expect(new Set(["a", "b", "c"].map((hash) => find(hash).libraryBookId)).size).toBe(3);
    expect(["a", "b", "c"].map((hash) => find(hash).title)).toEqual(["a", "b", "c"]);
    expect(["a", "b", "c"].flatMap((hash) => find(hash).logIds!).sort()).toEqual(["log-a", "log-of-the-book"]);
  });
});

describe("editing", () => {
  beforeEach(() => {
    add("a", { author: "Ana", identifier: "id-a" });
    add("b", { author: "Ana", identifier: "id-b" });
    books.join([{ fileHashes: ["a", "b"] }]);
  });

  it("changes every file that follows the book, and goes back", () => {
    const { before, changed } = books.save([{ fileHash: "a", patch: { author: "Beto", rating: 10 } }]);
    expect(changed).toHaveLength(2);
    expect(find("b")).toMatchObject({ author: "Beto", rating: 10, identifier: "id-b" });
    expect(books.restoreMetadata(before)).toHaveLength(2);
    expect(find("b")).toMatchObject({ author: "Ana", rating: 0 });
  });

  it("unlinks one field of one file, until it goes back to the book", () => {
    books.save([{ fileHash: "b", patch: { title: "Only here" }, scope: "file" }]);
    books.save([{ fileHash: "a", patch: { title: "General", author: "Beto" }, scope: "book" }]);
    expect(find("a").title).toBe("General");
    expect(find("b")).toMatchObject({ title: "Only here", author: "Beto" });
    expect(books.get("a")).toMatchObject({ values: { title: "General" }, detached: { a: [], b: ["title"] } });
    books.save([{ fileHash: "b", patch: {}, attach: ["title"] }]);
    expect(find("b").title).toBe("General");
  });

  it("leaves an empty text where a value went away, so that the file loses it too", () => {
    const { before } = books.save([{ fileHash: "a", patch: { publisher: "P" }, scope: "book" }]);
    books.restoreMetadata(before);
    expect([find("a").publisher, find("b").publisher]).toEqual(["", ""]);
    books.save([{ fileHash: "b", patch: { series: "S" }, scope: "file" }]);
    books.save([{ fileHash: "b", patch: {}, attach: ["series"] }]);
    expect(find("b").series).toBe("");
  });

  it("links again a value that is the same as in the book", () => {
    books.save([{ fileHash: "b", patch: { publisher: "X" }, scope: "file" }]);
    books.save([{ fileHash: "b", patch: { publisher: "" }, scope: "file" }]);
    expect(books.get("b")!.detached.b).toEqual([]);
  });

  it("keeps a cover of one file apart from the one of the book", () => {
    books.setCover("a", "/covers/book.webp");
    books.setCover("b", "/covers/b.webp", "file");
    books.setDrawnCover("a", "/covers/drawn.webp");
    expect([find("a").thumbnailPath, find("b").thumbnailPath]).toEqual(["/covers/book.webp", "/covers/b.webp"]);
    expect(books.storedCovers()).toContain("/covers/book.webp");
  });

  it("finds the new title in the search", () => {
    books.save([{ fileHash: "a", patch: { title: "Quasar" }, scope: "book" }]);
    expect(db.prepare("SELECT COUNT(*) FROM documents_fts WHERE title = 'Quasar'").pluck().get()).toBe(2);
  });
});

describe("a file that goes away", () => {
  it("comes back to its book with what it had", () => {
    add("a");
    const id = add("b", { currentPage: 12, notes: "mine" });
    const category = db.prepare("INSERT INTO categories (name) VALUES ('Shelf')").run().lastInsertRowid;
    db.prepare("INSERT INTO document_categories (documentId, categoryId) VALUES (?, ?)").run(id, category);
    books.join([{ fileHashes: ["a", "b"] }]);
    expect(books.depart("b")).toBe(true);
    expect(find("a").bookFiles).toBe(1);
    books.save([{ fileHash: "a", patch: { author: "Ana" } }]);
    expect(books.comeBack("b", { filePath: "/library/new/b.epub", fileName: "b.epub", folderPath: "new" })).toBe(id);
    expect(find("b")).toMatchObject({ libraryBookId: find("a").libraryBookId, currentPage: 12, notes: "mine", author: "Ana", filePath: "/library/new/b.epub" });
    expect(db.prepare("SELECT COUNT(*) FROM document_categories WHERE documentId = ?").pluck().get(id)).toBe(1);
    expect(books.comeBack("never", {})).toBeUndefined();
  });

  it("keeps the book of the only file, and its log, through a restart", () => {
    add("a", { rating: 8 });
    books.linkLog("a", "log");
    books.depart("a");
    books.repair();
    books.comeBack("a", { filePath: "/library/a.epub" });
    expect(find("a")).toMatchObject({ rating: 8, logIds: ["log"] });
  });

  it("goes with its book when this is joined meanwhile", () => {
    for (const hash of ["a", "b", "c"]) add(hash);
    books.join([{ fileHashes: ["b", "c"] }]);
    books.depart("c");
    books.join([{ fileHashes: ["a", "b"] }]);
    books.comeBack("c", { filePath: "/library/c.epub" });
    expect(find("c")).toMatchObject({ libraryBookId: find("a").libraryBookId, bookFiles: 3 });
  });
});

it("takes the first status from the reading, and gives one to files with none after a repair", () => {
  add("a");
  add("b");
  books.join([{ fileHashes: ["a", "b"] }]);
  db.prepare("UPDATE documents SET readingStatus = 'reading' WHERE fileHash = 'a'").run();
  books.noticeStatus("a");
  expect(find("b").readingStatus).toBe("reading");
  db.prepare("INSERT INTO documents (title, fileHash, filePath) VALUES ('Lost', 'lost', '/library/lost.epub')").run();
  books.repair();
  expect(find("lost")).toMatchObject({ bookFiles: 1, logIds: [] });
});

it("completes, on start, the files that know less than their book", () => {
  add("a", { title: "Cosmos", author: "Ana" });
  add("b", { title: "Cosmos" });
  books.join([{ fileHashes: ["a", "b"] }]);
  books.save([{ fileHash: "a", patch: { title: "Mine" }, scope: "file" }]);
  const whole = snapshot();
  db.prepare("UPDATE documents SET author = NULL, readingStatus = NULL WHERE fileHash = 'b'").run();
  books.repair();
  expect(find("b").author).toBe("Ana");
  expect(find("a").title).toBe("Mine");
  expect(snapshot()).toBe(whole);
  // What was erased waits, as empty text, to be erased in the file too.
  books.save([{ fileHash: "a", patch: { author: "" }, scope: "book" }]);
  const cleared = snapshot();
  books.repair();
  expect(snapshot()).toBe(cleared);
});
