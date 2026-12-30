import { describe, expect, it } from "vitest";
import {
  authorsCompatible,
  distinctKey,
  findDuplicateGroups,
  normalizeDuplicateTitle,
  normalizeIsbn,
  type DuplicateCandidate,
} from "../features/library/model/duplicates";

let id = 0;
const book = (fileHash: string, title: string, extra: Partial<DuplicateCandidate> = {}): DuplicateCandidate => ({ id: id += 1, fileHash, title, ...extra });
const brief = (files: DuplicateCandidate[], options?: Parameters<typeof findDuplicateGroups>[1]) =>
  findDuplicateGroups(files, options).map((group) => `${group.sure ? "sure" : "check"} ${group.books.map((item) => item.files.map((file) => file.fileHash).join("+") + (item.doubt ? `?${item.doubt}` : "")).sort().join(" ")}`);

describe("duplicate normalization", () => {
  it("drops extensions, subtitles, bracketed noise, accents and leading articles", () => {
    expect(normalizeDuplicateTitle("O Príncipe: Edição comentada (Retail).epub", "epub")).toBe("principe");
    expect(normalizeDuplicateTitle("The Hobbit [v2]")).toBe("hobbit");
    expect(normalizeDuplicateTitle("Dom Casmurro - Machado de Assis")).toBe("dom casmurro");
  });

  it("normalizes ISBN-10 to ISBN-13", () => {
    expect(normalizeIsbn("0-306-40615-2")).toBe("9780306406157");
    expect(normalizeIsbn("978-0-306-40615-7")).toBe("9780306406157");
    expect(normalizeIsbn("abc")).toBeNull();
  });

  it("treats unknown authors as compatible but requires a shared name otherwise", () => {
    expect(authorsCompatible(null, "J. R. R. Tolkien")).toBe(true);
    expect(authorsCompatible("Tolkien, J.R.R.", "J. R. R. Tolkien")).toBe(true);
    expect(authorsCompatible("Machado de Assis", "José de Alencar")).toBe(false);
  });
});

describe("findDuplicateGroups", () => {
  const ana = { author: "Ana Souza" };

  it("is sure of the same title and author, and of a conversion next to its source", () => {
    expect(brief([
      book("a", "Dom Casmurro.epub", { fileType: "epub", author: "Machado de Assis" }),
      book("b", "Dom Casmurro.pdf", { fileType: "pdf", author: "Assis, Machado de" }),
      book("c", "Metadata title", { filePath: "/books/scan 12.pdf" }),
      book("d", "scan 12", { filePath: "/books/scan 12.epub" }),
      book("e", "scan 12 of another folder", { filePath: "/other/scan 12.epub" }),
    ])).toEqual(["sure a b", "sure c d"]);
  });

  it("asks when an author is missing, the titles differ or the ISBN is another", () => {
    expect(brief([book("a", "Ensaio", ana), book("b", "Ensaio")])).toEqual(["check a b?noAuthor"]);
    expect(brief([book("a", "Cosmos", ana), book("b", "Cosmos: uma viagem", ana)])).toEqual(["check a b?titles"]);
    expect(brief([book("a", "Memórias Póstumas", ana), book("b", "Memorias Postuma", ana)])).toEqual(["check a b?titles"]);
    expect(brief([book("a", "Poemas", { ...ana, isbn: "9780306406157" }), book("b", "Poemas", { ...ana, isbn: "9781861972712" })])).toEqual(["check a b?isbn"]);
    expect(brief([book("a", "Um", { isbn: "0-306-40615-2" }), book("b", "Outro", { identifier: "urn:isbn:9780306406157" })])).toEqual(["check a b?titles"]);
  });

  it("keeps volumes, books of a series and other authors apart", () => {
    expect(brief([
      book("a", "One Piece Vol 24", ana), book("b", "One Piece Vol 25", ana),
      book("c", "Harry Potter: A Pedra", ana), book("d", "Harry Potter: A Câmara", ana),
      book("e", "Poemas", ana), book("f", "Poemas", { author: "Carlos Drummond" }),
      book("g", "Diário", { author: "John Smith" }), book("h", "Diário", { author: "Adam Smith" }),
      book("i", "Fundamentos de Fisica"), book("j", "Fundamentos de Fisico"),
    ])).toEqual([]);
  });

  it("puts one in doubt next to the ones that are sure", () => {
    expect(brief([book("a", "Ensaio", ana), book("b", "Ensaio", ana), book("c", "Ensaio")])).toEqual(["sure a b c?noAuthor"]);
  });

  it("does not suggest the files of one book, only the book to others", () => {
    const joined = { ...ana, libraryBookId: "book" };
    expect(brief([book("a", "Ensaio", joined), book("b", "Ensaio", joined)])).toEqual([]);
    expect(brief([book("a", "Ensaio", joined), book("b", "Ensaio", joined), book("c", "Ensaio", ana)])).toEqual(["sure a+b c"]);
  });

  it("never suggests a dismissed pair, but can show it", () => {
    const files = [book("a", "Ensaio", ana), book("b", "Ensaio", ana), book("c", "Ensaio", ana)];
    const distinct = new Set([distinctKey(files[2]!.id, files[0]!.id)]);
    expect(brief(files, { distinct })).toEqual(["sure a b"]);
    expect(brief(files, { distinct, dismissed: true })).toEqual(["sure a c"]);
  });

  it("looks through a big library quickly", () => {
    const files = Array.from({ length: 5000 }, (_, index) => book(`f${index}`, `Livro ${index % 2500} das coisas`, { author: `Autor${index % 2500} Silva` }));
    const start = performance.now();
    expect(findDuplicateGroups(files)).toHaveLength(2500);
    expect(performance.now() - start).toBeLessThan(15_000);
  });
});
