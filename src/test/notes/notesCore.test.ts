import { describe, expect, it } from "vitest";
import {
  citedIn,
  createTextQuote,
  densityBuckets,
  filterNotes,
  groupByChapter,
  isHighlightOnly,
  isNoteLocator,
  locateTextQuote,
  noteDisplayTitle,
  notesToMarkdown,
  normalizeTags,
  parseWikiLinks,
  pdfPosition,
  sortNotes,
  sourceMarks,
  withQuotesKept,
  withQuotesShown,
  writtenText,
  type Note,
  type NoteAnchor,
} from "../../core/notes";

function anchor(noteId: string, position: number, extra: Partial<NoteAnchor> = {}): NoteAnchor {
  return {
    id: `${noteId}-${position}`,
    noteId,
    sourceKey: "book",
    locator: { format: "pdf", page: 1, rects: [] },
    excerpt: null,
    position,
    page: 1,
    chapter: null,
    createdAt: "2026-01-01T00:00:00Z",
    ...extra,
  };
}

function note(id: string, extra: Partial<Note> = {}): Note {
  return {
    id,
    sourceKey: "book",
    title: null,
    body: "",
    color: "yellow",
    tags: [],
    anchors: [],
    citations: [],
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...extra,
  };
}

describe("notes core", () => {
  it("parses wiki links once, keeping the first spelling", () => {
    expect(parseWikiLinks("[[Entropy]] vs [[entropy|it]] and [[ Heat  death ]]")).toEqual(["Entropy", "Heat death"]);
  });

  it("tells what was written from what was quoted", () => {
    const body = "{{cite:cite-1}}\n\nMy own words";
    const cited = note("a", { body, citations: [anchor("a", 0, { id: "cite-1", excerpt: "quoted words" })] });
    expect(citedIn(" {{cite:cite-1}} ")).toBe("cite-1");
    expect(citedIn("see {{cite:cite-1}}")).toBeNull();
    expect(writtenText(body).trim()).toBe("My own words");
    expect(noteDisplayTitle(cited)).toBe("My own words");
    expect(noteDisplayTitle({ ...cited, body: "{{cite:cite-1}}" })).toBe("quoted words");
    expect(filterNotes([cited], { query: "quoted" })).toHaveLength(1);
    expect(filterNotes([cited], { query: "cite" })).toHaveLength(0);
  });

  it("writes quotations out where they stand when exporting", () => {
    const cited = note("a", { body: "Before\n{{cite:cite-1}}\nAfter {{cite:gone}}\n{{cite:gone}}", citations: [anchor("a", 0, { id: "cite-1", excerpt: "quoted words", page: 7 })] });
    const text = notesToMarkdown(null, [cited], { page: (page: number) => `p. ${page}`, highlights: "Highlights" } as never);
    expect(text).toContain("Before\n\n> quoted words\n> — p. 7\n\nAfter {{cite:gone}}");
    expect(text).not.toContain("\n{{cite:gone}}");
  });

  it("names notes by title, first line or passage", () => {
    expect(noteDisplayTitle(note("a", { title: "Title", body: "Body" }))).toBe("Title");
    expect(noteDisplayTitle(note("a", { body: "\n## **First** line\nmore" }))).toBe("First line");
    expect(noteDisplayTitle(note("a", { anchors: [anchor("a", 0, { excerpt: "quoted  text" })] }))).toBe("quoted text");
    expect(isHighlightOnly(note("a"))).toBe(true);
  });

  it("sorts in reading order and groups by chapter", () => {
    const notes = [
      note("late", { anchors: [anchor("late", 0.9, { chapter: "Two" })] }),
      note("early", { anchors: [anchor("early", 0.1, { chapter: "One" })] }),
      note("mid", { anchors: [anchor("mid", 0.2, { chapter: "One" })] }),
    ];
    expect(sortNotes(notes, "text", "book").map((item) => item.id)).toEqual(["early", "mid", "late"]);
    expect(groupByChapter(notes, "book").map((section) => [section.chapter, section.notes.length])).toEqual([["One", 2], ["Two", 1]]);
  });

  it("filters by text without accents, colour and kind", () => {
    const notes = [
      note("a", { body: "Ação e reação", color: "blue" }),
      note("b", { anchors: [anchor("b", 0.1, { excerpt: "acao" })] }),
    ];
    expect(filterNotes(notes, { query: "acao" }).map((item) => item.id)).toEqual(["a", "b"]);
    expect(filterNotes(notes, { colors: ["blue"] }).map((item) => item.id)).toEqual(["a"]);
    expect(filterNotes(notes, { kind: "highlights" }).map((item) => item.id)).toEqual(["b"]);
  });

  it("builds map marks and density", () => {
    const notes = [note("a", { body: "x", anchors: [anchor("a", 0.05), anchor("a", 0.55)] }), note("b", { anchors: [anchor("b", 1)] })];
    const marks = sourceMarks(notes, "book");
    expect(marks.map((mark) => [mark.noteId, mark.written])).toEqual([["a", true], ["a", true], ["b", false]]);
    expect(densityBuckets(marks, 4)).toEqual([1, 0, 1, 1]);
  });

  it("normalizes tags and positions", () => {
    expect(normalizeTags(["#A", "a", "two words", ""])).toEqual(["a", "two-words"]);
    expect(pdfPosition(51, 0.5, 100)).toBeCloseTo(0.505);
    expect(pdfPosition(1, 0, 0)).toBe(0);
  });

  it("validates locators", () => {
    expect(isNoteLocator({ format: "pdf", page: 2, rects: [{ page: 2, left: 0, top: 0, width: 1, height: 1 }] })).toBe(true);
    expect(isNoteLocator({ format: "epub", cfi: "epubcfi(/6/4!/4/2)" })).toBe(true);
    expect(isNoteLocator({ format: "web", quote: "", prefix: "", suffix: "" })).toBe(false);
    expect(isNoteLocator({ format: "pdf", page: 0, rects: [] })).toBe(false);
  });

  it("finds a text quote again, using context to pick among repeats", () => {
    const text = "the cat sat. the cat ran. the cat slept.";
    const selector = createTextQuote(text, text.indexOf("cat ran") , text.indexOf("cat ran") + 3);
    const shifted = `Intro paragraph. ${text}`;
    const found = locateTextQuote(shifted, selector)!;
    expect(shifted.slice(found.start, found.end + 4)).toBe("cat ran");
    expect(locateTextQuote("nothing here", selector)).toBeNull();
  });
});

describe("notes markdown export", () => {
  it("writes notes with quoted passages, then highlights in reading order", async () => {
    const { notesToMarkdown } = await import("../../core/notes");
    const markdown = notesToMarkdown({ key: "book", title: "Book", url: null }, [
      note("hl", { anchors: [anchor("hl", 0.9, { excerpt: "a  highlight", page: 9 })] }),
      note("idea", { title: "Idea", body: "Links to [[Other]]", tags: ["x"], anchors: [anchor("idea", 0.1, { excerpt: "the source", page: 2, chapter: "One" })] }),
    ], { untitled: "Untitled", page: (page: number) => `p. ${page}`, passages: "Passages", highlights: "Highlights" });
    expect(markdown).toBe([
      "# Book",
      "",
      "## Idea",
      "",
      "#x",
      "",
      "Links to [[Other]]",
      "",
      "> the source",
      "> — p. 2, One",
      "",
      "## Highlights",
      "",
      "- “a highlight” (p. 9)",
      "",
    ].join("\n"));
  });
});

describe("quotations in a plain text field", () => {
  const cited = (id: string, excerpt: string | null) => ({ id, excerpt }) as NoteAnchor;
  const citations = [cited("cite-a", "Fear is\nthe mind-killer."), cited("cite-b", "Fear is the mind-killer."), cited("cite-c", null)];
  const body = "before\n\n{{cite:cite-a}}\n\nmiddle\n{{cite:cite-b}}\n{{cite:cite-c}}\n{{cite:gone}}";

  it("read as their passage and are kept as quotations", () => {
    const shown = withQuotesShown(body, citations);
    expect(shown).toBe("before\n\n> “Fear is the mind-killer.”\n\nmiddle\n> “Fear is the mind-killer.”\n{{cite:cite-c}}\n{{cite:gone}}");
    expect(withQuotesKept(shown, citations)).toBe(body);
  });

  it("become the reader's text once changed", () => {
    expect(withQuotesKept("> “Fear is mine.”", citations)).toBe("> “Fear is mine.”");
  });
});
