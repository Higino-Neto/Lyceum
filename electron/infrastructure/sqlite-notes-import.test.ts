import Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import type { ImportedNote, NotesRepository } from "../../src/core/notes";
import { createSqliteNotesRepository } from "./sqlite-notes-repository";

const MARKED = "2025-03-03T21:00:00.000Z";
const TEXT = "Fear is the mind-killer, the little death.";

function passage(id: string, text: string, more: Partial<ImportedNote> = {}, sourceKey = "book"): ImportedNote {
  return {
    id: `kindle-${id}`, body: "", tags: ["kindle"], createdAt: MARKED, source: { key: sourceKey, kind: "book", title: "Dune" },
    anchors: [{ sourceKey, locator: { format: "quote", quote: text }, excerpt: text, position: 0.1 }], ...more,
  };
}

describe("passages of a Kindle that is plugged in again", () => {
  let notes: NotesRepository;
  beforeEach(() => { notes = createSqliteNotesRepository(new Database(":memory:")); });

  it("makes the note longer when its passage was marked longer", () => {
    notes.importNotes([passage("a", TEXT)]);
    notes.update("kindle-a", { body: "mine", color: "green" });
    const longer = `${TEXT} I will face my fear.`;
    expect(notes.importNotes([passage("b", longer)])).toBe(0);
    expect(notes.importNotes([passage("b", longer)])).toBe(0);
    expect(notes.listBySource("book")).toEqual([expect.objectContaining({
      id: "kindle-a", body: "mine", color: "green", anchors: [expect.objectContaining({ excerpt: longer, locator: { format: "quote", quote: longer } })],
    })]);
  });

  it("does not take a short passage for part of another, nor two passages of the device for one", () => {
    notes.importNotes([passage("a", "Fear")]);
    expect(notes.importNotes([passage("b", TEXT)])).toBe(1);
    expect(notes.importNotes([passage("b", TEXT), passage("c", `${TEXT} And more.`)])).toBe(1);
  });

  it("leaves out what was deleted here, also when the device gives it another place", () => {
    notes.importNotes([passage("a", TEXT)]);
    notes.remove("kindle-a");
    expect(notes.importNotes([passage("a", TEXT)])).toBe(0);
    expect(notes.importNotes([passage("b", TEXT)])).toBe(0);
    expect(notes.listBySource("book")).toEqual([]);
  });

  it("follows the note of the device until something is written here", () => {
    notes.importNotes([passage("a", TEXT, { body: "first" })]);
    notes.importNotes([passage("a", TEXT, { body: "second" })]);
    expect(notes.get("kindle-a")?.body).toBe("second");
    notes.importNotes([passage("a", TEXT, { body: "third" })]);
    expect(notes.get("kindle-a")?.body).toBe("third");
    notes.update("kindle-a", { body: "mine" });
    notes.importNotes([passage("a", TEXT, { body: "fourth", bodyAt: "2099-01-01T00:00:00.000Z" })]);
    expect(notes.get("kindle-a")?.body).toBe("mine");
  });

  it("does not bring back a text erased here, unless a newer one was written on the device", () => {
    notes.importNotes([passage("a", TEXT, { body: "old", bodyAt: MARKED })]);
    notes.update("kindle-a", { body: "" });
    notes.importNotes([passage("a", TEXT, { body: "old", bodyAt: MARKED })]);
    expect(notes.get("kindle-a")?.body).toBe("");
    notes.importNotes([passage("a", TEXT, { body: "new", bodyAt: "2099-01-01T00:00:00.000Z" })]);
    expect(notes.get("kindle-a")?.body).toBe("new");
  });

  it("moves to the book once the library has it, with what was written about it", () => {
    notes.importNotes([passage("a", TEXT, {}, "kindle:x")]);
    const own = notes.create({ body: "about the book", source: { key: "kindle:x", kind: "book", title: "Dune" } });
    expect(notes.importNotes([passage("a", TEXT, {}, "hash")])).toBe(0);
    expect(notes.listBySource("hash").map(({ id }) => id).sort()).toEqual(["kindle-a", own.id].sort());
    expect(notes.snapshot().sources.map(({ key }) => key)).toEqual(["hash"]);
  });
});
