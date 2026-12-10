import { describe, expect, it } from "vitest";
import { searchBooks } from "../../mobile/library/librarySearch";
import type { MobileBook } from "../../mobile/types";

const book = (id: string, title: string, author?: string, fileName = `${id}.epub`): MobileBook => ({
  id, title, author, fileName, fileType: "epub", importedAt: "2026-01-01", currentPage: 1, totalPages: 1, category: "Geral", isFavorite: false,
});

const books = [
  book("1", "Crime e Castigo", "Fiódor Dostoiévski"),
  book("2", "Dom Quixote", "Miguel de Cervantes"),
  book("3", "Crafting Interpreters", "Robert Nystrom", "crafting-interpreters.pdf"),
  book("4", "Os Irmãos Karamázov", "Fiódor Dostoiévski"),
  book("5", "Atomic Habits", "James Clear"),
];

describe("library search", () => {
  it("ignores accents and case", () => {
    expect(searchBooks(books, "irmaos").map((item) => item.id)).toEqual(["4"]);
    expect(searchBooks(books, "DOSTOIEVSKI").map((item) => item.id).sort()).toEqual(["1", "4"]);
  });

  it("tolerates typos and partial words", () => {
    expect(searchBooks(books, "quixot")[0].id).toBe("2");
    expect(searchBooks(books, "dostoievsky").map((item) => item.id).sort()).toEqual(["1", "4"]);
    expect(searchBooks(books, "interpeters")[0].id).toBe("3");
    expect(searchBooks(books, "habts")[0].id).toBe("5");
  });

  it("requires every word to match", () => {
    expect(searchBooks(books, "crime castigo").map((item) => item.id)).toEqual(["1"]);
    expect(searchBooks(books, "crime nystrom")).toEqual([]);
  });

  it("returns everything for an empty query", () => {
    expect(searchBooks(books, "  ")).toHaveLength(5);
  });
});
