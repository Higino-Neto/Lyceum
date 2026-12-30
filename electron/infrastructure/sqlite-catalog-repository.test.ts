import Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { CURRENT_SQLITE_SCHEMA_VERSION, runDatabaseMigrations } from "../database-migrations";
import { createSqliteCatalogRepository } from "./sqlite-catalog-repository";
import { createSqliteDocumentMetadataRepository } from "./sqlite-document-metadata-repository";
import { createSqliteDocumentQueryRepository } from "./sqlite-document-query";
import { createSqliteLibraryBookRepository } from "./sqlite-library-book-repository";
import { createSqliteDocumentSearchIndex } from "./sqlite-document-search-index";
import { ensureApplicationSchema, ensureBootstrapSchema, ensurePostMigrationSchema } from "./sqlite-schema";

function open(version = CURRENT_SQLITE_SCHEMA_VERSION) {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  ensureBootstrapSchema(db);
  runDatabaseMigrations(db, 1);
  ensureApplicationSchema(db);
  runDatabaseMigrations(db, version);
  ensurePostMigrationSchema(db);
  return db;
}
const add = (db: Database.Database, hash: string, fields: Record<string, unknown> = {}) => {
  const row = { fileHash: hash, title: hash, filePath: `/books/${hash}.epub`, fileType: "epub", ...fields } as Record<string, unknown>;
  const names = Object.keys(row);
  db.prepare(`INSERT INTO documents (${names.join(",")}) VALUES (${names.map(() => "?").join(",")})`).run(...Object.values(row));
};

const booksOf = (db: Database.Database) => createSqliteLibraryBookRepository(db, createSqliteDocumentSearchIndex(db));

describe("catalog", () => {
  let db: Database.Database;
  beforeEach(() => { db = open(); });
  const setup = () => ({
    catalog: createSqliteCatalogRepository(db),
    metadata: createSqliteDocumentMetadataRepository(db, booksOf(db)),
    list: createSqliteDocumentQueryRepository(db, "/books"),
  });

  it("indexes the books a library already had", () => {
    const old = open(5);
    add(old, "a", { author: "Machado de Assis", subject: "Romance, Clássicos" });
    runDatabaseMigrations(old, CURRENT_SQLITE_SCHEMA_VERSION);
    const facets = createSqliteCatalogRepository(old).facetCounts();
    expect(facets.author).toEqual([{ value: "Machado de Assis", count: 1 }]);
    expect(facets.tag.map((tag) => tag.value)).toEqual(["Clássicos", "Romance"]);
  });

  it("counts and filters by facet, a tag with the ones below it", () => {
    const { catalog, metadata, list } = setup();
    add(db, "a", { language: "pt-BR", publishDate: "1899" });
    add(db, "b", { language: "por", publishDate: "1984-05" });
    booksOf(db).repair();
    metadata.updateMetadata("a", { subject: "Física/Óptica" });
    metadata.updateMetadata("b", { subject: "Física, Físico", author: "Ana & Beto" });
    const hashes = (facets: object) => list.list({ facets }).items.map((item) => item.fileHash).sort();
    expect(hashes({ tag: ["Física"] })).toEqual(["a", "b"]);
    expect(hashes({ tag: ["Física/Óptica"] })).toEqual(["a"]);
    expect(hashes({ tag: ["Física"], author: ["Beto"] })).toEqual(["b"]);
    expect(hashes({ decade: ["1980"] })).toEqual(["b"]);
    expect(catalog.facetCounts().language).toEqual([{ value: "pt", count: 2 }]);
    metadata.updateMetadata("b", { subject: "", author: "" });
    expect(catalog.facetCounts().author).toEqual([]);
  });

  it("counts the formats of one book once", () => {
    const { catalog } = setup();
    add(db, "a", { mainSubject: "poetry" });
    add(db, "b", { mainSubject: "poetry" });
    booksOf(db).repair();
    booksOf(db).join([{ fileHashes: ["a", "b"] }]);
    expect(catalog.facetCounts().mainSubject).toEqual([{ value: "poetry", count: 1 }]);
  });

  it("renames a tag with the ones below it, and one author among several", () => {
    const { catalog, metadata } = setup();
    add(db, "a");
    booksOf(db).repair();
    metadata.updateMetadata("a", { subject: "Fisica/Óptica, Fisicamente", author: "Assis, Machado de & Ana" });
    expect(catalog.tagRenames("Fisica", "Física")).toEqual([{ fileHash: "a", subject: "Física/Óptica, Fisicamente" }]);
    expect(catalog.tagRenames("Fisica", null)).toEqual([{ fileHash: "a", subject: "Fisicamente" }]);
    expect(catalog.authorRenames(["Assis, Machado de"], "Machado de Assis")).toEqual([{ fileHash: "a", author: "Machado de Assis & Ana" }]);
  });

  it("lists what a book lacks", () => {
    const { catalog } = setup();
    add(db, "a", { author: "Ana", description: "x", publishDate: "2000", language: "pt", publisher: "", subject: "y" });
    add(db, "b", { author: "Ana", description: "x", publishDate: "2000", language: "pt", publisher: "z", subject: "y" });
    expect(catalog.untidy(10, 0)).toMatchObject({ total: 1, complete: 1, items: [{ fileHash: "a", missing: ["publisher"] }] });
  });
});
