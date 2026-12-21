// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createDefaultConversionRegistry } from "../lib/lyceum/conversion/registry";
import { CONVERTIBLE_INPUT_FORMATS } from "../lib/lyceum/conversion/inputFormats";
import { canConvertBook, isSupportedConversionInput } from "../contexts/conversionOptions";
import type { BookWithThumbnail } from "../types/LibraryTypes";

describe("convertible input formats", () => {
  it("match the importers the main process registers", () => {
    expect([...CONVERTIBLE_INPUT_FORMATS].sort()).toEqual(createDefaultConversionRegistry().listInputFormats().sort());
  });

  it("let Word documents and Kindle/FB2 books into the conversion tab", () => {
    for (const format of ["docx", "mobi", "azw3", "fb2", "cbr"]) expect(isSupportedConversionInput(format)).toBe(true);
    const book = { fileType: "docx", filePath: "/docs/Relatório.docx" } as BookWithThumbnail;
    expect(canConvertBook(book, "pdf")).toBe(true);
    expect(canConvertBook(book, "epub")).toBe(true);
  });
});

describe("formats only the new converter knows", () => {
  const engine = { read: ["epub", "md", "odt", "rtf"], write: ["epub", "md", "fb2", "htmlz", "kepub"] };

  it("are offered only when that converter reads and writes them", () => {
    const notes = { fileType: "md", filePath: "/docs/notas.md" } as BookWithThumbnail;
    expect(canConvertBook(notes, "epub", engine)).toBe(true);
    expect(canConvertBook(notes, "epub")).toBe(false);
    expect(canConvertBook(notes, "md", engine)).toBe(false);
    expect(canConvertBook(notes, "kfx", engine)).toBe(false);
    const novel = { fileType: "epub", filePath: "/books/novel.epub" } as BookWithThumbnail;
    for (const target of ["md", "fb2", "htmlz"] as const) {
      expect(canConvertBook(novel, target, engine)).toBe(true);
      expect(canConvertBook(novel, target)).toBe(false);
    }
  });
});
