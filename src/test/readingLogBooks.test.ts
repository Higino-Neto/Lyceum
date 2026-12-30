import { describe, expect, it } from "vitest";
import { categoryLabel, groupCategories } from "../features/reading-log/categories";
import { externalBooks, isSameBook, linkedBooks } from "../features/reading-log/externalBooks";

const t = ((key: string) => ({ "reading:categories.names.math": "Matemática", "reading:categories.names.fiction": "Ficção" })[key] ?? key) as never;
const file = (patch: object) => ({ fileHash: "h", title: "Dune", author: "Frank Herbert", fileType: "epub", logIds: [], ...patch });

describe("reading-log categories", () => {
  it("translates known names and keeps unknown ones", () => {
    expect(categoryLabel("math", t)).toBe("Matemática");
    expect(categoryLabel("My own", t)).toBe("My own");
  });
  it("finds a category by its translated or stored name, accents aside", () => {
    const list = [{ id: "1", name: "math" }, { id: "2", name: "fiction" }];
    const ids = (query: string) => groupCategories(list, t, query).flatMap((group) => group.options.map((option) => option.id));
    expect(ids("matematica")).toEqual(["1"]);
    expect(ids("fiction")).toEqual(["2"]);
    expect(ids("")).toHaveLength(2);
  });
});

describe("logged books outside the library", () => {
  it("leaves linked books out and suggests the matching file", () => {
    const result = externalBooks(
      [{ id: "a", title: "Dune", author: "Herbert" }, { id: "b", title: "Emma" }, { id: "c", title: "Ulysses" }],
      [file({}), file({ fileHash: "e", title: "Emma", author: null, logIds: ["b"] })],
    );
    expect(result.map(({ book, match }) => [book.id, match?.fileHash ?? null])).toEqual([["a", "h"], ["c", null]]);
  });
  const suggested = (title: string, files: object[], author?: string) =>
    externalBooks([{ id: "a", title, author }], files.map((patch) => file({ author: null, ...patch })))[0]?.match?.fileHash ?? null;
  it("suggests very similar titles and file names that carry the author", () => {
    expect(suggested("Grande Sertao Veredas", [{ fileHash: "g", title: "Grande Sertão: Veredas.epub" }])).toBe("g");
    expect(suggested("Crime e Castigo", [{ fileHash: "c", title: "Dostoiévski - Crime e Castigo.pdf", fileType: "pdf" }])).toBe("c");
    expect(suggested("The Pragmatic Programer", [{ fileHash: "p", title: "The Pragmatic Programmer" }])).toBe("p");
  });
  it("does not suggest another volume, another author or a loose word", () => {
    expect(suggested("Cálculo volume 1", [{ title: "Cálculo volume 2" }])).toBeNull();
    expect(suggested("The Pragmatic Programer", [{ title: "The Pragmatic Programmer", author: "Someone Else" }], "Andrew Hunt")).toBeNull();
    expect(suggested("History", [{ title: "A Brief History of Time" }])).toBeNull();
  });
  it("pairs linked books with their file", () => {
    const files = [file({ fileHash: "e", logIds: ["b"] }), file({ fileHash: "x" })];
    expect(linkedBooks([{ id: "a", title: "Dune" }, { id: "b", title: "Emma" }], files).map(({ book, file: linked }) => [book.id, linked.fileHash])).toEqual([["b", "e"]]);
  });
  it("never joins two different authors or ISBNs", () => {
    expect(isSameBook({ id: "a", title: "Dune", author: "Someone Else" }, file({}))).toBe(false);
    expect(isSameBook({ id: "a", title: "Dune", isbn: "9780441172719" }, file({ isbn: "9788576573135" }))).toBe(false);
  });
});
