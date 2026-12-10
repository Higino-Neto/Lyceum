import { describe, expect, it } from "vitest";
import { diffFolder, alreadyKnown } from "../../mobile/sources/folderScan";
import { tapAction } from "../../mobile/reader/tapZones";
import { clampRatio, scrollAfterZoom } from "../../mobile/reader/pdf/pinchZoom";
import { maxCanvasPixelsFor } from "../../mobile/reader/pdf/canvasBudget";
import { classifyError } from "../../mobile/ui/humanError";
import type { MobileBook } from "../../mobile/types";

function book(id: string, patch: Partial<MobileBook>): MobileBook {
  return { id, title: id, fileName: `${id}.pdf`, fileType: "pdf", currentPage: 1, totalPages: 1, importedAt: "2026-01-01", category: "Geral", ...patch } as MobileBook;
}

describe("diffFolder", () => {
  const files = [
    { path: "/d/a.pdf", name: "a.pdf", size: 10, modifiedAt: 1000 },
    { path: "/d/sub/b.pdf", name: "b.pdf", size: 20, modifiedAt: 1000 },
    { path: "/d/new.epub", name: "new.epub", size: 5, modifiedAt: 1000 },
    { path: "/d/c.pdf", name: "c.pdf", size: 31, modifiedAt: 9000 },
  ];
  it("classifies added, moved, changed, missing and restored files", () => {
    const books = [
      book("a", { sourceFolderId: "s", sourceUri: "/d/a.pdf", fileSize: 10, sourceModifiedAt: 1000 }),
      book("b", { sourceFolderId: "s", sourceUri: "/d/b.pdf", fileSize: 20 }),
      book("c", { sourceFolderId: "s", sourceUri: "/d/c.pdf", fileSize: 30, sourceModifiedAt: 1000 }),
      book("gone", { sourceFolderId: "s", sourceUri: "/d/gone.pdf", fileSize: 1 }),
      book("other", { sourceFolderId: "x", sourceUri: "/e/z.pdf", fileSize: 1 }),
    ];
    const diff = diffFolder(books, files, "s");
    expect(diff.added.map((file) => file.name)).toEqual(["new.epub"]);
    expect(diff.moved.map((entry) => entry.book.id)).toEqual(["b"]);
    expect(diff.changed.map((entry) => entry.book.id)).toEqual(["c"]);
    expect(diff.missing.map((entry) => entry.id)).toEqual(["gone"]);
    const restored = diffFolder([book("a", { sourceFolderId: "s", sourceUri: "/d/a.pdf", fileSize: 10, missing: true })], files, "s");
    expect(restored.restored).toHaveLength(1);
    expect(restored.missing).toHaveLength(0);
  });
  it("never reports an already-missing book twice", () => {
    const diff = diffFolder([book("gone", { sourceFolderId: "s", sourceUri: "/d/gone.pdf", missing: true })], [], "s");
    expect(diff.missing).toHaveLength(0);
  });
  it("recognises a file that is already in the library", () => {
    expect(alreadyKnown([book("a", { fileName: "a.pdf", fileSize: 10 })], files[0])).toBe(true);
    expect(alreadyKnown([], files[0])).toBe(false);
  });
});

describe("reader gestures", () => {
  it("uses edges for page turns and the rest (top included) for the menu", () => {
    expect(tapAction(10, 400, { pagedEdges: true })).toBe("previous");
    expect(tapAction(390, 400, { pagedEdges: true })).toBe("next");
    expect(tapAction(200, 400, { pagedEdges: true })).toBe("toggle");
    expect(tapAction(10, 400, { pagedEdges: false })).toBe("toggle");
  });
  it("keeps the pinch focus fixed and clamps the zoom", () => {
    expect(scrollAfterZoom(100, 200, 50, 50, 2)).toEqual({ left: 250, top: 450 });
    expect(clampRatio(4, 2)).toBeCloseTo(1.25);
    expect(clampRatio(1, 0.1)).toBeCloseTo(0.5);
  });
  it("gives small-memory phones a small canvas budget", () => {
    expect(maxCanvasPixelsFor(2, 720 * 1560)).toBeLessThanOrEqual(4_194_304);
    expect(maxCanvasPixelsFor(8, 1080 * 2400)).toBeGreaterThan(6_000_000);
  });
});

describe("human errors", () => {
  it("maps technical failures to plain categories", () => {
    expect(classifyError(new TypeError("Failed to fetch"))).toBe("offline");
    expect(classifyError(new Error("ENOSPC: no space left"))).toBe("storageFull");
    expect(classifyError(new Error("Permission denied"))).toBe("permission");
    expect(classifyError(new Error("weird"))).toBe("unknown");
  });
});
