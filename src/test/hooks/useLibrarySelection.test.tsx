import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useLibrarySelection } from "../../pages/Library/hooks/useLibrarySelection";
import type { BookWithThumbnail } from "../../types/LibraryTypes";

function book(fileHash: string, overrides: Partial<BookWithThumbnail> = {}): BookWithThumbnail {
  return {
    id: fileHash.charCodeAt(0),
    title: fileHash,
    filePath: `/library/${fileHash}.epub`,
    fileHash,
    fileType: "epub",
    currentPage: 0,
    lastOpenedAt: "",
    isSynced: 1,
    ...overrides,
  } as BookWithThumbnail;
}

function setup(books: BookWithThumbnail[], selectedBook: BookWithThumbnail | null = null) {
  const onClear = vi.fn();
  const displayBooksRef = { current: books };
  const hook = renderHook(() => useLibrarySelection({ displayBooksRef, selectedBook, onClear }));
  return { ...hook, onClear };
}

describe("useLibrarySelection", () => {
  const merged = book("m1", { bookId: "group", mergedBooks: [book("m1", { bookId: "group" }), book("m2", { bookId: "group" })] });
  const books = [book("a"), merged, book("c"), book("d")];

  it("selects every file of a merged book and toggles them off together", () => {
    const { result } = setup(books);
    act(() => result.current.toggleSelection(merged));
    expect([...result.current.selectedHashes].sort()).toEqual(["m1", "m2"]);
    act(() => result.current.toggleSelection(merged));
    expect(result.current.selectedHashes.size).toBe(0);
  });

  it("Shift+click selects the range from the last clicked book", () => {
    const { result } = setup(books);
    act(() => result.current.toggleSelection(books[0]!));
    act(() => result.current.toggleSelection(books[2]!, { shiftKey: true, ctrlKey: false }));
    expect([...result.current.selectedHashes].sort()).toEqual(["a", "c", "m1", "m2"]);
  });

  it("Shift+click does not start from a book that is no longer selected", () => {
    const { result } = setup(books);
    act(() => result.current.toggleSelection(books[0]!));
    act(() => result.current.toggleSelection(books[0]!));
    act(() => result.current.toggleSelection(books[2]!, { shiftKey: true, ctrlKey: false }));
    expect([...result.current.selectedHashes]).toEqual(["c"]);
  });

  it("Ctrl+click starts from the book open in the detail panel", () => {
    const { result } = setup(books, books[3]!);
    act(() => result.current.toggleSelection(books[0]!, { shiftKey: false, ctrlKey: true }));
    expect([...result.current.selectedHashes].sort()).toEqual(["a", "d"]);
  });

  it("a format chip toggles a single file of a merged book", () => {
    const { result } = setup(books);
    act(() => result.current.toggleFileSelection(merged.mergedBooks![1]!));
    expect([...result.current.selectedHashes]).toEqual(["m2"]);
    expect(result.current.getSelectedFile("m2")?.fileHash).toBe("m2");
  });

  it("a menu acts on the selection only when it was opened on a selected book", () => {
    const { result } = setup(books);
    expect(result.current.filesForMenu(merged)).toEqual({ selection: false, files: merged.mergedBooks });
    act(() => result.current.addToSelection(merged));
    act(() => result.current.addToSelection(books[0]!));
    expect(result.current.filesForMenu(merged)).toMatchObject({ selection: true, files: { length: 3 } });
    const other = books.find((book) => book !== merged && book !== books[0])!;
    expect(result.current.filesForMenu(other)).toEqual({ selection: false, files: [other] });
  });

  it("clearSelection also drops a drag in progress; resetSelection does not", () => {
    const { result, onClear } = setup(books);
    act(() => result.current.selectAll(books));
    expect(result.current.selectedFiles).toHaveLength(5);
    act(() => result.current.resetSelection());
    expect(onClear).not.toHaveBeenCalled();
    act(() => result.current.selectAll(books));
    act(() => result.current.clearSelection());
    expect(result.current.selectedHashes.size).toBe(0);
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
