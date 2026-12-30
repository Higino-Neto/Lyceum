import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CURRENT_SQLITE_SCHEMA_VERSION, runDatabaseMigrations } from "../database-migrations";
import { ensureApplicationSchema, ensureBootstrapSchema } from "./sqlite-schema";
import { createSqliteNotesRepository } from "./sqlite-notes-repository";
import type { NoteAnchorInput, NoteSourceInput } from "../../src/core/notes/model";

let db: Database.Database;

const book: NoteSourceInput = { key: "book-hash", kind: "book", title: "A Book", fileType: "pdf", filePath: "/a.pdf" };

function pdfAnchor(page: number, position: number, excerpt = "passage"): NoteAnchorInput {
  return {
    sourceKey: book.key,
    locator: { format: "pdf", page, rects: [{ page, left: 0.1, top: 0.2, width: 0.5, height: 0.02 }] },
    excerpt,
    position,
    chapter: "Chapter 1",
  };
}

beforeEach(() => {
  db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  ensureBootstrapSchema(db);
  runDatabaseMigrations(db, 1);
  ensureApplicationSchema(db);
  runDatabaseMigrations(db, CURRENT_SQLITE_SCHEMA_VERSION);
});

afterEach(() => {
  db.close();
});

describe("SQLite notes repository", () => {
  it("creates a highlight-only note with its passage and source", () => {
    const notes = createSqliteNotesRepository(db);
    const note = notes.create({ source: book, color: "green", anchors: [pdfAnchor(3, 0.25)] });

    expect(note).toMatchObject({ sourceKey: "book-hash", title: null, body: "", color: "green" });
    expect(note.anchors).toHaveLength(1);
    expect(note.anchors[0]).toMatchObject({ page: 3, excerpt: "passage", chapter: "Chapter 1", position: 0.25 });

    const snapshot = notes.snapshot();
    expect(snapshot.sources).toEqual([expect.objectContaining({ key: "book-hash", title: "A Book", noteCount: 1 })]);
  });

  it("keeps several passages on one note, from different sources", () => {
    const notes = createSqliteNotesRepository(db);
    const note = notes.create({ source: book, title: "Entropy", anchors: [pdfAnchor(1, 0.1)] });
    const article: NoteSourceInput = { key: "web:example.com/a", kind: "web", title: "Article", url: "https://example.com/a" };
    const updated = notes.addAnchor(note.id, {
      sourceKey: article.key,
      locator: { format: "web", quote: "disorder", prefix: "", suffix: "" },
      position: 0.5,
    }, article);

    expect(updated.anchors.map((anchor) => anchor.sourceKey).sort()).toEqual(["book-hash", "web:example.com/a"]);
    expect(notes.listBySource(article.key).map((item) => item.id)).toEqual([note.id]);

    const removed = notes.removeAnchor(updated.anchors[0].id);
    expect(removed?.anchors).toHaveLength(1);
  });

  it("allows notes with the same title and loose notes without source", () => {
    const notes = createSqliteNotesRepository(db);
    notes.create({ source: book, title: "Idea" });
    expect(() => notes.create({ source: book, title: "idea" })).not.toThrow();
    expect(notes.create({ body: "A loose thought" }).sourceKey).toBeNull();
  });

  it("links notes from [[Title]] in the body and by hand", () => {
    const notes = createSqliteNotesRepository(db);
    const target = notes.create({ source: book, title: "Second law" });
    const other = notes.create({ source: book, title: "Heat" });
    const note = notes.create({ source: book, body: "See [[second law]] and [[Missing]]." });

    expect(notes.snapshot().links).toEqual([
      expect.objectContaining({ noteAId: [note.id, target.id].sort()[0], noteBId: [note.id, target.id].sort()[1] }),
    ]);

    notes.link(other.id, note.id);
    expect(notes.snapshot().links).toHaveLength(2);
    expect(notes.unlink(note.id, other.id)).toBe(true);
    expect(() => notes.link(note.id, note.id)).toThrow();
  });

  it("updates text, colour and normalized tags", () => {
    const notes = createSqliteNotesRepository(db);
    const note = notes.create({ source: book, anchors: [pdfAnchor(2, 0.2)] });
    const updated = notes.update(note.id, { body: "Now with text", color: "blue", tags: ["#Physics", "physics", " open question "] });
    expect(updated).toMatchObject({ body: "Now with text", color: "blue", tags: ["physics", "open-question"] });
    expect(updated.anchors).toHaveLength(1);
  });

  it("soft deletes and restores a note with its passages and links", () => {
    const notes = createSqliteNotesRepository(db);
    const a = notes.create({ source: book, title: "A", anchors: [pdfAnchor(1, 0.1)] });
    const b = notes.create({ source: book, title: "B" });
    notes.link(a.id, b.id);

    expect(notes.remove(a.id)).toBe(true);
    expect(notes.get(a.id)).toBeNull();
    expect(notes.snapshot().links).toHaveLength(0);
    expect(notes.snapshot().notes.map((note) => note.id)).toEqual([b.id]);

    const restored = notes.restore(a.id);
    expect(restored?.anchors).toHaveLength(1);
    expect(notes.snapshot().links).toHaveLength(1);
  });

  it("keeps a passage nobody coloured without a colour, and lets it get one", () => {
    const notes = createSqliteNotesRepository(db);
    const note = notes.create({ source: book, color: "none", anchors: [pdfAnchor(1, 0.1)] });
    expect(notes.get(note.id)?.color).toBe("none");
    expect(notes.update(note.id, { color: "pink" }).color).toBe("pink");
  });

  it("copies a quoted passage without placing the note in the other book", () => {
    const notes = createSqliteNotesRepository(db);
    const other: NoteSourceInput = { key: "other", kind: "book", title: "Other", fileType: "pdf" };
    const marked = notes.create({ source: other, anchors: [{ ...pdfAnchor(9, 0.9, "quoted"), sourceKey: other.key }] });
    const note = notes.create({ source: book, anchors: [pdfAnchor(1, 0.1)] });
    const citation = notes.cite(note.id, { ...pdfAnchor(9, 0.9, "quoted"), sourceKey: other.key }, other);
    notes.update(note.id, { body: `Before\n\n{{cite:${citation.id}}}` });

    expect(notes.get(note.id)).toMatchObject({ anchors: [{ excerpt: "passage" }], citations: [{ id: citation.id, excerpt: "quoted" }] });
    expect(notes.listBySource(other.key).map(({ id }) => id)).toEqual([marked.id]);
    expect(notes.snapshot().sources.find(({ key }) => key === other.key)?.noteCount).toBe(1);

    // The quotation is a copy: it outlives the note it came from.
    notes.remove(marked.id);
    expect(notes.get(note.id)?.citations).toHaveLength(1);
  });

  it("rejects invalid passages", () => {
    const notes = createSqliteNotesRepository(db);
    expect(() => notes.create({
      source: book,
      anchors: [{ sourceKey: book.key, locator: { format: "epub", cfi: "nope" }, position: 0 }],
    })).toThrow();
  });
});

describe("Key Concept migration", () => {
  it("turns key concepts and relations into notes and links", () => {
    const legacy = new Database(":memory:");
    legacy.pragma("foreign_keys = ON");
    ensureBootstrapSchema(legacy);
    runDatabaseMigrations(legacy, 1);
    ensureApplicationSchema(legacy);
    runDatabaseMigrations(legacy, 4);
    legacy.prepare("INSERT INTO documents (title, fileHash, numPages, filePath, fileType) VALUES (?, ?, ?, ?, ?)")
      .run("Thermodynamics", "thermo", 100, "/t.pdf", "pdf");
    const insert = legacy.prepare(`
      INSERT INTO key_concepts (id, bookId, title, note, excerpt, highlightJson, page, createdAt, updatedAt)
      VALUES (?, 'thermo', ?, ?, ?, ?, ?, '2026-01-02 03:04:05', '2026-01-02 03:04:05')
    `);
    insert.run("concept-a", "Entropy", "Measure of disorder", "entropy is...", JSON.stringify({
      rects: [{ page: 51, left: 0.1, top: 0.5, width: 0.3, height: 0.02 }],
    }), 51);
    insert.run("concept-b", "Heat", null, null, null, 10);
    legacy.prepare("INSERT INTO concept_relations (bookId, conceptAId, conceptBId) VALUES ('thermo', 'concept-a', 'concept-b')").run();

    runDatabaseMigrations(legacy, CURRENT_SQLITE_SCHEMA_VERSION);
    const snapshot = createSqliteNotesRepository(legacy).snapshot();

    const entropy = snapshot.notes.find((note) => note.id === "concept-a")!;
    expect(entropy).toMatchObject({ title: "Entropy", body: "Measure of disorder", sourceKey: "thermo", createdAt: "2026-01-02T03:04:05Z" });
    expect(entropy.anchors[0]).toMatchObject({ page: 51, excerpt: "entropy is...", position: 0.505 });
    expect(entropy.anchors[0].locator).toEqual({ format: "pdf", page: 51, rects: [{ page: 51, left: 0.1, top: 0.5, width: 0.3, height: 0.02 }] });
    expect(snapshot.notes.find((note) => note.id === "concept-b")?.anchors[0].locator).toEqual({ format: "pdf", page: 10, rects: [] });
    expect(snapshot.links).toEqual([expect.objectContaining({ noteAId: "concept-a", noteBId: "concept-b" })]);
    expect(snapshot.sources).toEqual([expect.objectContaining({ key: "thermo", title: "Thermodynamics", fileType: "pdf", filePath: "/t.pdf" })]);
    legacy.close();
  });
});
