import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CURRENT_SQLITE_SCHEMA_VERSION, runDatabaseMigrations } from "../database-migrations";
import { ensureApplicationSchema, ensureBootstrapSchema } from "./sqlite-schema";
import { createSqliteDocumentQueryRepository, tokenizeDocumentSearch } from "./sqlite-document-query";

let db: Database.Database;
const libraryPath = "/data/library";

function addDocument(
  hash: string,
  title: string,
  folderPath: string,
  fileType: string,
  isSynced: number,
  numPages: number,
): void {
  const filePath = `${folderPath}/${hash}.${fileType}`;
  const result = db.prepare(
    `INSERT INTO documents (title, filePath, fileName, folderPath, fileHash, fileType, isSynced, numPages, libraryBookId)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(title, filePath, `${hash}.${fileType}`, folderPath, hash, fileType, isSynced, numPages, `book-${hash}`);
  db.prepare(
    "INSERT INTO documents_fts (documentId, title, author, folderPath, fileType) VALUES (?, ?, ?, ?, ?)",
  ).run(result.lastInsertRowid, title, "", folderPath, fileType);
}

beforeEach(() => {
  db = new Database(":memory:");
  ensureBootstrapSchema(db);
  runDatabaseMigrations(db, 1);
  ensureApplicationSchema(db);
  runDatabaseMigrations(db, CURRENT_SQLITE_SCHEMA_VERSION);
  addDocument("a", "Álgebra", libraryPath, "pdf", 1, 200);
  addDocument("b", "Biografia", `${libraryPath}/historia`, "epub", 1, 100);
  addDocument("c", "Cálculo", `${libraryPath}/historia/antiga`, "pdf", 0, 50);
});

afterEach(() => {
  db.close();
});

describe("SQLite document query repository", () => {
  it("normalizes accented search into safe FTS prefix tokens", () => {
    expect(tokenizeDocumentSearch(" Álge-bra! ")).toBe("alge* bra*");
    expect(tokenizeDocumentSearch("…")).toBe("");
  });

  it("paginates and sorts without changing the total", () => {
    const repository = createSqliteDocumentQueryRepository(db, libraryPath);
    expect(repository.list({ sort: "title_asc", limit: 2 })).toMatchObject({
      total: 3,
      limit: 2,
      offset: 0,
      hasMore: true,
    });
    expect(repository.list({ sort: "pages_desc", limit: 2, offset: 2 }).items.map((item) => item.fileHash))
      .toEqual(["c"]);
    expect(repository.list({ limit: 999 }).limit).toBe(200);
  });

  it("sorts by author, series and rating with missing values last", () => {
    const repository = createSqliteDocumentQueryRepository(db, libraryPath);
    db.prepare("UPDATE documents SET author = 'Zélia', series = 'Saga', seriesIndex = '2', rating = 7 WHERE fileHash = 'a'").run();
    db.prepare("UPDATE documents SET author = 'Ana', series = 'Saga', seriesIndex = '10', rating = 9 WHERE fileHash = 'b'").run();
    const order = (sort: Parameters<typeof repository.list>[0]) => repository.list(sort).items.map((item) => item.fileHash);

    expect(order({ sort: "author_asc" })).toEqual(["b", "a", "c"]);
    expect(order({ sort: "author_desc" })).toEqual(["a", "b", "c"]);
    expect(order({ sort: "series_asc" })).toEqual(["a", "b", "c"]);
    expect(order({ sort: "series_desc" })).toEqual(["b", "a", "c"]);
    expect(order({ sort: "rating_desc" })).toEqual(["b", "a", "c"]);
    expect(order({ sort: "type_asc" })[0]).toBe("b");
    expect(order({ sort: "type_desc" })[2]).toBe("b");
  });

  it("combines sync, format, folder and FTS filters", () => {
    const repository = createSqliteDocumentQueryRepository(db, libraryPath);
    expect(repository.list({ section: "synced", fileType: "pdf" }).items.map((item) => item.fileHash))
      .toEqual(["a"]);
    expect(repository.list({ section: "unsynced", fileType: "epub,pdf" }).items.map((item) => item.fileHash))
      .toEqual(["c"]);
    expect(repository.list({ search: "Álgebra" }).items.map((item) => item.fileHash))
      .toEqual(["a"]);
    expect(repository.list({ folderPath: "historia", includeSubfolders: false }).items.map((item) => item.fileHash))
      .toEqual(["b"]);
    expect(repository.list({ folderPath: "historia", includeSubfolders: true }).items.map((item) => item.fileHash))
      .toEqual(["b", "c"]);
  });

  it("filters by explicit and inferred reading status", () => {
    const repository = createSqliteDocumentQueryRepository(db, libraryPath);
    // "a": explicit status. "b": inferred from progress (reached last page). "c": untouched -> unknown.
    db.prepare("UPDATE documents SET readingStatus = 'want_to_read' WHERE fileHash = 'a'").run();
    db.prepare("UPDATE documents SET currentPage = 100, numPages = 100 WHERE fileHash = 'b'").run();

    expect(repository.list({ readingStatuses: ["want_to_read"] }).items.map((item) => item.fileHash))
      .toEqual(["a"]);
    expect(repository.list({ readingStatuses: ["read"] }).items.map((item) => item.fileHash))
      .toEqual(["b"]);
    expect(repository.list({ readingStatuses: ["unknown"] }).items.map((item) => item.fileHash))
      .toEqual(["c"]);
    expect(repository.list({ readingStatuses: ["want_to_read", "read", "paused"] }).total).toBe(2);
    expect(repository.list({ readingStatuses: [] }).total).toBe(0);
    expect(repository.list({ readingStatuses: null }).total).toBe(3);
    expect(repository.list({ readingStatus: "all" }).total).toBe(3);
    expect(repository.list({ readingStatus: "reading" }).total).toBe(0);
  });

  it("counts documents in normalized folders", () => {
    const repository = createSqliteDocumentQueryRepository(db, libraryPath);
    expect(repository.folderCounts()).toEqual({
      "/data/library": 1,
      "/data/library/historia": 1,
      "/data/library/historia/antiga": 1,
    });
  });

  it("adds up a folder, or the whole library, counting the formats of a book once", () => {
    db.prepare("UPDATE documents SET libraryBookId = 'one', numPages = 200, fileSize = 10, rating = 8 WHERE fileHash = 'a'").run();
    db.prepare("UPDATE documents SET libraryBookId = 'one', numPages = 180, currentPage = 90, fileSize = 5, fileType = 'epub' WHERE fileHash = 'b'").run();
    db.prepare("UPDATE documents SET numPages = 40, readingStatus = 'read', fileSize = 1 WHERE fileHash = 'c'").run();
    const repository = createSqliteDocumentQueryRepository(db, libraryPath);
    const all = repository.overview(null, true);
    expect(all).toMatchObject({ books: 2, files: 3, size: 16, pages: 240, pagesRead: 130, rating: 8, rated: 1 });
    expect(all.formats.reduce((sum, format) => sum + format.count, 0)).toBe(3);
    expect(all.latest).toHaveLength(2);
    const folder = repository.overview("Historia", false);
    expect(folder.files).toBe(repository.list({ folderPath: "Historia", includeSubfolders: false }).total);
    expect(repository.overview("Historia", true).files).toBe(repository.list({ folderPath: "Historia" }).total);
    expect(repository.overview("Nothing here", true)).toMatchObject({ books: 0, size: 0, pages: 0, rating: null, latest: [] });
  });

  it("resolves document identities and legacy status queries", () => {
    db.prepare("UPDATE documents SET processingStatus = 'completed' WHERE fileHash IN ('a', 'c')").run();
    db.prepare(
      "UPDATE documents SET libraryBookId = ?, category = ?, processingStatus = ?, lastOpenedAt = ? WHERE fileHash = ?",
    ).run("logical-book", "Ensaios", "failed", "2030-01-01T00:00:00.000Z", "b");
    const repository = createSqliteDocumentQueryRepository(db, libraryPath);
    const document = repository.byHash("b")!;
    expect(repository.all()).toHaveLength(3);
    expect(repository.byFilePath(document.filePath)?.id).toBe(document.id);
    expect(repository.byTitle("Biografia")?.id).toBe(document.id);
    expect(repository.byId(document.id)?.fileHash).toBe("b");
    expect(repository.byLibraryBook("logical-book").map(({ fileHash }) => fileHash)).toEqual(["b"]);
    expect(repository.lastOpened()?.fileHash).toBe("b");
    expect(repository.bySyncStatus(false).map(({ fileHash }) => fileHash)).toEqual(["c"]);
    expect(repository.legacyCategories()).toEqual(["Ensaios"]);
    expect(repository.searchTitles("Biog").map(({ fileHash }) => fileHash)).toEqual(["b"]);
    expect(repository.pendingProcessing().map(({ fileHash }) => fileHash)).toEqual(["b"]);
    expect(repository.byHash("missing")).toBeUndefined();
  });

  it("falls back to typo-tolerant matching when FTS finds nothing", () => {
    const repository = createSqliteDocumentQueryRepository(db, libraryPath);
    expect(repository.list({ search: "biogarfia" }).items.map((item) => item.fileHash)).toEqual(["b"]);
    expect(repository.list({ search: "biogarfia", section: "unsynced" }).items).toEqual([]);
  });

  it("ranks title matches before folder matches when sorting by title", () => {
    const repository = createSqliteDocumentQueryRepository(db, libraryPath);
    addDocument("d", "Antologia", `${libraryPath}/calculo`, "pdf", 1, 10);
    expect(repository.list({ search: "calculo", sort: "title_asc" }).items.map((item) => item.fileHash))
      .toEqual(["c", "d"]);
  });
});
