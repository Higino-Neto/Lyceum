import type { Stats } from "node:fs";
import { describe, expect, it } from "vitest";
import { isIgnoredWatchPath, watchIgnoreFor } from "./watcher-ignores";

const file = { isFile: () => true } as Stats;
const dir = { isFile: () => false } as Stats;

describe("watch ignore filter", () => {
  it("watches folders and book files only", () => {
    expect(isIgnoredWatchPath("/lib/Math", dir)).toBe(false);
    expect(isIgnoredWatchPath("/lib/Math/Stewart.pdf", file)).toBe(false);
    expect(isIgnoredWatchPath("/lib/Le Horla.EPUB", file)).toBe(false);
    expect(isIgnoredWatchPath("/lib/cover.jpg", file)).toBe(true);
    expect(isIgnoredWatchPath("/lib/notes.zip", file)).toBe(true);
  });

  it("ignores hidden entries, OS artifacts and partial downloads before stats", () => {
    expect(isIgnoredWatchPath("/lib/.git")).toBe(true);
    expect(isIgnoredWatchPath("/lib/Thumbs.db")).toBe(true);
    expect(isIgnoredWatchPath("/dl/node_modules")).toBe(true);
    expect(isIgnoredWatchPath("/dl/book.pdf.crdownload")).toBe(true);
    expect(isIgnoredWatchPath("/dl/book.pdf")).toBe(false);
  });

  it("ignores the lock files Microsoft Office writes beside open documents", () => {
    expect(isIgnoredWatchPath("/docs/~$latorio.docx", file)).toBe(true);
    expect(isIgnoredWatchPath("/docs/Relatorio.docx", file)).toBe(false);
  });

  it("never ignores a watched root, even a hidden one", () => {
    const ignored = watchIgnoreFor(["/home/u/.books"]);
    expect(ignored("/home/u/.books", dir)).toBe(false);
    expect(ignored("/home/u/.books/.cache", dir)).toBe(true);
  });
});
