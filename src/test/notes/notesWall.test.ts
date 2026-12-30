import { describe, expect, it } from "vitest";
import { fromMatch, isWideNote, plainPreview, searchPieces, wallBooks, wallNoteKind, wallSections, wallSpot, type Note } from "../../core/notes";

let made = 0;
function note(id: string, position: number | null, chapter: string | null = null, extra: Partial<Note> = {}): Note {
  made += 1;
  const at = new Date(Date.UTC(2026, 0, 1, 0, made)).toISOString();
  return {
    id, sourceKey: "book", title: null, body: "", color: "yellow", tags: [], citations: [], createdAt: at, updatedAt: at,
    anchors: position === null ? [] : [{
      id: `a-${id}`, noteId: id, sourceKey: "book", locator: { format: "pdf", page: 1, rects: [] },
      excerpt: `passage ${id}`, position, page: 1, chapter, createdAt: at,
    }],
    ...extra,
  };
}
const shape = (notes: Note[]) => wallSections(notes, "book").map(({ about, chapters, notes: found }) =>
  `${about ? "about" : chapters.join("+") || "-"}: ${found.map(({ id }) => id).join(" ")}`);

describe("the wall of notes", () => {
  it("hangs what is about the book first and the passages in reading order", () => {
    const notes = [note("late", 0.9, "Two"), note("w", null, null, { title: "Mine" }), note("a", 0.1, "One"), note("b", 0.2, "One"), note("c", 0.3, "One")];
    expect(shape(notes)).toEqual(["about: w", "One: a b c", "Two: late"]);
  });

  it("keeps the order after an edit or another colour", () => {
    const notes = [note("a", 0.1, "One"), note("b", 0.2, "One"), note("w1", null, null, { body: "x" }), note("w2", null, null, { body: "y" })];
    const edited = notes.map((one) => (one.id === "w2" || one.id === "b" ? { ...one, color: "pink" as const, updatedAt: "2030-01-01T00:00:00Z" } : one)).reverse();
    expect(shape(edited)).toEqual(shape(notes));
  });

  it("puts small neighbouring chapters together, up to a row", () => {
    const notes = ["1", "2", "3", "4", "5"].map((chapter, index) => note(chapter, index / 10, chapter));
    expect(shape(notes)).toEqual(["1+2+3+4: 1 2 3 4", "5: 5"]);
    const big = [0, 1, 2].map((index) => note(`b${index}`, 0.5 + index / 100, "Big"));
    expect(shape([...notes.slice(0, 1), ...big, note("z", 0.9, "End")])).toEqual(["1: 1", "Big: b0 b1 b2", "End: z"]);
  });

  it("leaves a passage of no chapter in the one it comes after", () => {
    expect(shape([note("a", 0.1, "One"), note("b", 0.2), note("c", 0.3, "One")])).toEqual(["One: a b c"]);
    expect(shape([note("a", 0.1), note("b", 0.2)])).toEqual(["-: a b"]);
  });

  it("shows the books written in last first, and loose notes on their own", () => {
    const notes = [note("a", 0.1), note("x", 0.1, null, { sourceKey: "other", anchors: [] }), note("l", null, null, { sourceKey: null })];
    expect(wallBooks(notes).map(({ key }) => key)).toEqual(["loose", "other", "book"]);
  });

  it("tells the kinds and the wide notes", () => {
    const long = "word ".repeat(60);
    expect(wallNoteKind(note("a", 0.1))).toBe("passage");
    expect(wallNoteKind(note("a", 0.1, null, { body: "x" }))).toBe("annotated");
    expect(isWideNote(note("a", null, null, { body: long }))).toBe(true);
    expect(isWideNote(note("a", 0.1, null, { body: long }))).toBe(false);
  });

  it("knows the place of a note as the grid fills it", () => {
    const place = (widths: number[], index: number, columns: number) => Object.values(wallSpot(widths, index, columns)).join();
    expect([0, 1, 2, 3].map((index) => place([2, 1, 2, 1], index, 4))).toEqual(["0,0", "0,2", "1,0", "0,3"]);
    expect(place([1, 1, 1], 2, 2)).toBe("1,0");
    expect(place([2, 2], 1, 1)).toBe("1,0");
  });

  it("previews what was written without the marks", () => {
    expect(plainPreview("## Head\n\n- **one**\n- *two*\n\n{{cite:cite-1}}\n\n[[Entropy|it]] and 2*3*4 snake_case_name"))
      .toBe("Head\n• one\n• two\nit and 2*3*4 snake_case_name");
  });

  it("starts a long text near what was found", () => {
    const text = `${"lorem ipsum ".repeat(20)}hábito e mais`;
    expect(fromMatch(text, "habito", 60)).toMatch(/^…(lorem|ipsum).{0,40}hábito e mais$/);
    expect(fromMatch(text, "lorem", 60)).toBe(text);
    expect(fromMatch(text, "nada", 60)).toBe(text);
  });

  it("marks what a search found whatever the accents", () => {
    expect(searchPieces("A Emoção é", "emocao")).toEqual([
      { text: "A ", found: false }, { text: "Emoção", found: true }, { text: " é", found: false },
    ]);
    expect(searchPieces("abc", " ")).toEqual([{ text: "abc", found: false }]);
  });
});
