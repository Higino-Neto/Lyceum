import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSqliteNotesRepository } from "../infrastructure/sqlite-notes-repository";

vi.mock("../local-database", () => ({
  getAllDocuments: () => [{ fileHash: "hash", title: "Dune", author: "Frank Herbert", fileType: "epub", filePath: "/b/dune.epub", fileName: "dune.epub", fileSize: 1 }],
}));
vi.mock("./usb-devices", () => ({ KINDLE_CLIPPINGS: /^$/, scanUsbDevices: () => [] }));

const { readKindleMarks } = await import("./kindle-marks");

describe("marks of a Kindle", () => {
  let folder: string;
  beforeEach(() => { folder = fs.mkdtempSync(path.join(os.tmpdir(), "marks-test-")); });
  afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

  it("brings passages and words to the book of the library, once", async () => {
    const clippings = path.join(folder, "My Clippings.txt");
    fs.writeFileSync(clippings, "Dune (Herbert, Frank)\r\n- Your Highlight on Location 10-12 | Added on Monday, March 3, 2025 9:00:00 PM\r\n\r\nFear is the mind-killer.\r\n==========\r\nOther (Someone)\r\n- Your Highlight on Location 5-6 | Added on Monday, March 3, 2025 9:00:00 PM\r\n\r\ntext\r\n==========\r\n");
    const vocabulary = path.join(folder, "vocab.db");
    const db = new Database(vocabulary);
    db.exec(`
      CREATE TABLE WORDS (id TEXT PRIMARY KEY, word TEXT, stem TEXT, lang TEXT, category INTEGER, timestamp INTEGER, profileid TEXT);
      CREATE TABLE LOOKUPS (id TEXT PRIMARY KEY, word_key TEXT, book_key TEXT, dict_key TEXT, pos TEXT, usage TEXT, timestamp INTEGER);
      CREATE TABLE BOOK_INFO (id TEXT PRIMARY KEY, asin TEXT, guid TEXT, lang TEXT, title TEXT, authors TEXT);
      INSERT INTO WORDS VALUES ('en:dunes', 'dunes', 'dune', 'en-GB', 100, 1, '');
      INSERT INTO BOOK_INFO VALUES ('b', 'X', 'g', 'en', 'Dune', 'Herbert, Frank');
      INSERT INTO LOOKUPS VALUES ('l', 'en:dunes', 'b', 'd', '1', 'The  dunes moved. ', 1741035600000);
    `);
    db.close();

    const { notes, marks } = await readKindleMarks([clippings, vocabulary]);
    expect(marks.words).toEqual([expect.objectContaining({ word: "dunes", lemma: "dune", language: "en", learned: true, sentence: "The dunes moved.", bookKey: "hash" })]);

    const repository = createSqliteNotesRepository(new Database(":memory:"));
    expect(repository.importNotes(notes)).toBe(2);
    const dune = repository.listBySource("hash");
    expect(dune[0]?.anchors[0]).toMatchObject({ excerpt: "Fear is the mind-killer.", locator: { format: "quote" } });
    repository.remove(dune[0]!.id);
    expect(repository.importNotes(notes)).toBe(0);
    expect(repository.listBySource("hash")).toEqual([]);
  });
});
