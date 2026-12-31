import { describe, expect, it } from "vitest";
import { BOOK_WORD, type KnowledgeSnapshot, type LearningAnnotation } from "../../core/language-learning";
import { parseClippings } from "../../features/kindle/clippings";
import { asTable, byLastLookup, byMonth, formIn, vocabularyOf } from "../../features/kindle/vocabulary";

const lookup = (targetId: string, note: string, createdAt: string, quote = "") =>
  ({ id: `${targetId}${createdAt}`, targetId, category: BOOK_WORD, note, quote, documentId: "b", chapterId: "Book", createdAt }) as LearningAnnotation;
const states = new Map([["fr", { verre: { state: "learning", label: "verre" }, main: { state: "known", label: "main" } } as unknown as KnowledgeSnapshot["lemmas"]]]);

describe("the words of a Kindle", () => {
  const words = vocabularyOf([
    lookup("fr:verre", "verres", "2025-03-03T12:00:00.000Z"),
    lookup("fr:main", "mains", "2025-04-10T12:00:00.000Z"),
    lookup("fr:verre", "verre", "2025-05-03T12:00:00.000Z"),
    { ...lookup("fr:x", "x", "2025-05-03T12:00:00.000Z"), category: "note" } as LearningAnnotation,
  ], states);

  it("are one each, with every time they were looked up", () => {
    expect(words.map(({ label, mastered, lookups }) => [label, mastered, lookups.map(({ form }) => form)])).toEqual([["verre", false, ["verre", "verres"]], ["main", true, ["mains"]]]);
  });

  it("go by when they were last looked up, by month", () => {
    expect(byLastLookup(words, "oldest").map(({ label }) => label)).toEqual(["main", "verre"]);
    expect(byMonth(byLastLookup(words, "newest")).map(({ month, words: some }) => [month, some.length])).toEqual([["2025-05", 1], ["2025-04", 1]]);
  });

  it("are found whole in their sentence", () => {
    expect(formIn("La maintenance de la main", "Main")).toEqual([21, 25]);
    expect(formIn("Rien", "main")).toBeNull();
  });

  it("are copied one a line", () => {
    expect(asTable([{ label: "verre", meaning: "vidro, copo", sentence: "Un\tverre\n d'eau" }])).toBe("verre\tvidro, copo\tUn verre d'eau");
  });
});

it("a note changed on the Kindle takes the place of the first", () => {
  const entry = (kind: string, text: string, minute: string) => `Dune (Frank Herbert)\n- Your ${kind} on Location 10-12 | Added on Monday, March 3, 2025 9:${minute}:00 PM\n\n${text}\n==========\n`;
  const [passage] = parseClippings(entry("Highlight", "Fear.", "00") + entry("Note", "true", "01") + entry("Note", "true, and more", "02"));
  expect(passage).toMatchObject({ note: "true, and more", notedAt: new Date(2025, 2, 3, 21, 2).toISOString() });
});
