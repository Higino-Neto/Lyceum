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
