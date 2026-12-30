import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useLibrarySelection } from "../../pages/Library/hooks/useLibrarySelection";
import type { BookWithThumbnail } from "../../types/LibraryTypes";

function book(fileHash: string, overrides: Partial<BookWithThumbnail> = {}): BookWithThumbnail {
  return {
    id: [...fileHash].reduce((sum, letter) => sum * 256 + letter.charCodeAt(0), 0),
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

function setup(books: BookWithThumbnail[]) {
  const onClear = vi.fn();
  const displayBooksRef = { current: books };
  const hook = renderHook(() => useLibrarySelection({ displayBooksRef, onClear }));
  return { ...hook, onClear };
}

describe("useLibrarySelection", () => {
  const merged = book("m1", { libraryBookId: "group", bookFiles: 2, mergedBooks: [book("m1", { libraryBookId: "group", bookFiles: 2 }), book("m2", { libraryBookId: "group", bookFiles: 2 })] });
  const books = [book("a"), merged, book("c"), book("d")];

  const CTRL = { ctrlKey: true };
  const SHIFT = { shiftKey: true };
  const hashes = (result: { current: ReturnType<typeof useLibrarySelection> }) => [...result.current.selectedHashes].sort();

  it("a click selects only that book, with all its files", () => {
    const { result } = setup(books);
    act(() => result.current.select(books[0]!));
    act(() => result.current.select(merged));
    expect(hashes(result)).toEqual(["m1", "m2"]);
    act(() => result.current.select(merged));
    expect(hashes(result)).toEqual(["m1", "m2"]);
  });

  it("Ctrl adds and takes a book", () => {
    const { result } = setup(books);
    act(() => result.current.select(books[3]!));
    act(() => result.current.select(merged, CTRL));
    expect(hashes(result)).toEqual(["d", "m1", "m2"]);
    act(() => result.current.select(merged, CTRL));
    expect(hashes(result)).toEqual(["d"]);
  });

  it("Shift selects from where the last click was, again and again", () => {
    const { result } = setup(books);
    act(() => result.current.select(books[2]!));
    act(() => result.current.select(books[0]!, SHIFT));
    expect(hashes(result)).toEqual(["a", "c", "m1", "m2"]);
    act(() => result.current.select(books[3]!, SHIFT));
    expect(hashes(result)).toEqual(["c", "d"]);
    act(() => result.current.select(books[0]!));
    act(() => result.current.select(books[3]!, CTRL));
    act(() => result.current.select(books[2]!, { ...SHIFT, ...CTRL }));
    expect(hashes(result)).toEqual(["a", "c", "d"]);
  });

  it("a format selects only its file, and the whole book the second time", () => {
    const { result } = setup(books);
    const file = merged.mergedBooks![1]!;
    act(() => result.current.selectFile(merged, file));
    expect(hashes(result)).toEqual(["m2"]);
    expect(result.current.getSelectedFile("m2")?.fileHash).toBe("m2");
    act(() => result.current.selectFile(merged, file));
    expect(hashes(result)).toEqual(["m1", "m2"]);
  });

  it("a format of a book that is selected is taken off, and put back", () => {
    const { result } = setup(books);
    act(() => result.current.select(merged));
    act(() => result.current.selectFile(merged, merged.mergedBooks![0]!));
    expect(hashes(result)).toEqual(["m2"]);
    act(() => result.current.selectFile(merged, merged.mergedBooks![0]!));
    expect(hashes(result)).toEqual(["m1", "m2"]);
  });

  it("the right button keeps the selection it is on, and moves it otherwise", () => {
    const { result } = setup(books);
    act(() => result.current.selectAll([books[0]!, merged]));
    act(() => { expect(result.current.selectForMenu(merged)).toHaveLength(3); });
    act(() => { expect(result.current.selectForMenu(books[3]!).map((file) => file.fileHash)).toEqual(["d"]); });
    expect(hashes(result)).toEqual(["d"]);
    expect(result.current.focus).toEqual({ hash: "d", framed: false });
  });

  it("a box replaces the selection, or adds to it", () => {
    const { result } = setup(books);
    act(() => result.current.select(books[3]!));
    const before = result.current.selected;
    act(() => result.current.selectBox([books[0]!], before));
    expect(hashes(result)).toEqual(["a", "d"]);
    act(() => result.current.selectBox([], new Map()));
    expect(hashes(result)).toEqual([]);
  });

  it("follows a file whose hash changed when it was written", () => {
    const { result } = setup(books);
    act(() => result.current.selectFile(merged, merged.mergedBooks![1]!));
    const written = book("m9", { libraryBookId: "group", bookFiles: 2 });
    act(() => result.current.renew({ ...merged, mergedBooks: [merged.mergedBooks![0]!, written] }, "m9"));
    expect(hashes(result)).toEqual(["m9"]);
  });

  it("inverts the selection", () => {
    const { result } = setup(books);
    act(() => result.current.select(merged));
    act(() => result.current.invertSelection(books));
    expect(hashes(result)).toEqual(["a", "c", "d"]);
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
