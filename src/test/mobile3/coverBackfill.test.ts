import { describe, expect, it } from "vitest";
import { needsCoverExtraction } from "../../mobile/sources/folderScan";
import type { MobileBook } from "../../mobile/types";

const book = (patch: Partial<MobileBook>) => ({ id: "b", title: "T", fileType: "pdf", storagePath: "lyceum-books/b.pdf", ...patch }) as MobileBook;

describe("cover backfill", () => {
  it("picks PDFs and EPUBs that still show a generated cover", () => {
    expect(needsCoverExtraction(book({ thumbnailSource: "generated" }))).toBe(true);
    expect(needsCoverExtraction(book({ fileType: "epub", storagePath: undefined, sourceUri: "/storage/x.epub" }))).toBe(true);
  });

  it("leaves real covers, earlier attempts, missing files and other formats alone", () => {
    expect(needsCoverExtraction(book({ thumbnailSource: "extracted" }))).toBe(false);
    expect(needsCoverExtraction(book({ thumbnailExtractAttempted: true }))).toBe(false);
    expect(needsCoverExtraction(book({ missing: true }))).toBe(false);
    expect(needsCoverExtraction(book({ fileType: "txt" }))).toBe(false);
  });
});
