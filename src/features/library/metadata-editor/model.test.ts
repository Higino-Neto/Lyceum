import { describe, expect, it } from "vitest";
import type { BookMetadataCandidate } from "../../../api/bookMetadataSearch";
import type { BookWithThumbnail } from "../../../types/LibraryTypes";
import { changedFields, fillGaps, formOf, optionsFor, patchOf, relevant, searchText, setShared, sharedForm, sharedOptions, takeOption, type Form } from "./model";

const form = (fields: Partial<Form>): Form => ({ ...formOf({ title: "" } as BookWithThumbnail), ...fields });
const candidate = (fields: Partial<BookMetadataCandidate>): BookMetadataCandidate => ({
  id: "x", source: "google", sourceLabel: "", title: "Frankenstein", authors: ["Mary Shelley"], categories: [], ...fields,
});
const subjects = [{ id: "fiction", label: "Ficção" }, { id: "horror", label: "Terror" }];
const bantam = candidate({ publisher: "Bantam", publishedDate: "1981", isbn13: "9780553212471", language: "en", categories: ["Fiction", "Horror"] });
const titan = candidate({ source: "loc", publisher: "Titan", publishedDate: "2014", language: "en", description: "Long text", categories: ["Horror"] });

describe("one book", () => {
  it("reads the book without the extension and saves only what changed", () => {
    const before = formOf({ title: "Dune.epub", fileType: "epub", rating: 0, author: "Frank Herbert" } as BookWithThumbnail);
    expect(before).toMatchObject({ title: "Dune", rating: "", author: "Frank Herbert" });
    const now = { ...before, author: "", mainSubject: "horror", rating: "8" };
    expect(changedFields(before, now)).toEqual(["author", "mainSubject", "rating"]);
    expect(patchOf(before, now, subjects)).toEqual({ author: "", mainSubject: "horror", mainSubjectLabel: "Terror", rating: 8 });
  });
  it("brings the whole edition along, never half of another", () => {
    const before = form({ title: "Frankenstein" });
    const first = takeOption(before, "publisher", optionsFor(before, before, [titan, bantam], subjects).publisher!.find(({ value }) => value === "Bantam")!);
    expect(first).toMatchObject({ publisher: "Bantam", publishDate: "1981", isbn: "9780553212471" });
    const second = takeOption(first, "publisher", optionsFor(first, before, [titan, bantam], subjects).publisher!.find(({ value }) => value === "Titan")!);
    expect(second).toMatchObject({ publisher: "Titan", publishDate: "2014", isbn: "" });
  });
  it("fills a file name from one edition", () => {
    expect(fillGaps(form({ title: "frankenstein_shelley_v2" }), "frankenstein shelley", [titan, bantam], subjects)).toMatchObject({
      title: "Frankenstein", author: "Mary Shelley", publisher: "Bantam", publishDate: "1981", description: "Long text", mainSubject: "horror", subject: "Horror",
    });
  });
  it("takes the authors most results name", () => {
    const crowded = { ...bantam, authors: ["Mary Shelley", "Victor Frankenstein"] };
    const filled = fillGaps(form({ title: "Frankenstein" }), "", [crowded, titan, candidate({ source: "apple" })], subjects);
    expect(filled).toMatchObject({ author: "Mary Shelley", publisher: "Bantam" });
    const pair = candidate({ title: "Good Omens", authors: ["Terry Pratchett", "Neil Gaiman"] });
    expect(fillGaps(form({ title: "Good Omens" }), "", [pair, { ...pair, source: "loc" }], subjects).author).toBe("Terry Pratchett & Neil Gaiman");
  });
  it("keeps what is there and does not mix editions", () => {
    const filled = fillGaps(form({ title: "Frankenstein", author: "Mary Shelley", publisher: "Other" }), "", [titan, bantam], subjects);
    expect(filled).toMatchObject({ publisher: "Other", publishDate: "", isbn: "", language: "en" });
  });
  it("does not fill from another book of the same author, nor from a doubtful one", () => {
    const dune = form({ title: "Dune", author: "Frank Herbert" });
    expect(fillGaps(dune, "Dune", [candidate({ title: "Dune Messiah", authors: ["Frank Herbert"], publisher: "Ace" })], subjects)).toBe(dune);
    const home = form({ title: "Home" });
    expect(fillGaps(home, "Home", [candidate({ title: "Home", authors: ["A B"] }), candidate({ title: "Home", authors: ["C D"] })], subjects)).toBe(home);
  });
  it("takes the best result when it is asked to trust it, never another author", () => {
    const home = form({ title: "Home" });
    const results = [candidate({ title: "Home Again", authors: ["E F"] }), candidate({ title: "Home", authors: ["A B"], publisher: "One" }), candidate({ title: "Home", authors: ["C D"], publishedDate: "2001" })];
    expect(fillGaps(home, "Home", results, subjects, true)).toMatchObject({ author: "A B", publisher: "One", publishDate: "" });
    const signed = form({ title: "Home", author: "X Y" });
    expect(fillGaps(signed, "Home", results, subjects, true)).toBe(signed);
    // No edition matches the publisher it has, but the date still helps.
    expect(fillGaps(form({ title: "Frankenstein", author: "Mary Shelley", publisher: "Other" }), "", [titan, bantam], subjects, true)).toMatchObject({ publisher: "Other", publishDate: "2014", isbn: "" });
  });
  it("cleans the search text and leaves other books out", () => {
    expect(searchText("frankenstein_shelley (z-lib)_v2")).toBe("frankenstein shelley");
    const other = candidate({ title: "Cooking at home", authors: ["Ann Cook"] });
    expect(relevant(form({ title: "Frankenstein" }), "Frankenstein", [other, bantam])).toEqual([bantam]);
    expect(relevant(form({ title: "abc" }), "abc", [other])).toEqual([]);
    expect(relevant(form({ title: "abc" }), "Mary Shelley", [other, bantam])).toEqual([bantam]);
    const unsigned = candidate({ authors: [] });
    expect(relevant(form({ title: "Frankenstein" }), "Frankenstein", [unsigned, bantam])).toEqual([unsigned, bantam]);
    // A wrong author does not hide the book.
    expect(relevant(form({ title: "Frankenstein", author: "Unknown" }), "Frankenstein", [bantam])).toEqual([bantam]);
  });
});

describe("many books", () => {
  const forms = [form({ author: "A", subject: "Classics, Horror", language: "en" }), form({ author: "B", subject: "Classics", language: "en" })];
  it("shows what they share and how many have the rest", () => {
    const shared = sharedForm(forms);
    expect(shared).toMatchObject({ author: "", subject: "Classics", language: "en" });
    const options = sharedOptions(forms, [], subjects);
    expect(options.subject).toEqual([{ value: "Horror", label: undefined, count: 1 }]);
    expect(options.language).toEqual([]);
    expect(options.title).toBeUndefined();
  });
  it("adds and takes shared tags, keeping the ones of each book", () => {
    const shared = sharedForm(forms);
    expect(setShared(forms[0]!, "subject", "Gothic", shared).subject).toBe("Horror, Gothic");
    expect(setShared(forms[1]!, "subject", "Classics, Gothic", shared).subject).toBe("Classics, Gothic");
  });
});
