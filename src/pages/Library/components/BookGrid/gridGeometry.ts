import type { Box } from "./useSelectionBox";

/** Where the books are in the list, without asking the page: most of them are not drawn. */
export interface GridGeometry {
  count: number;
  columns: number;
  rowHeight: number;
  /** Space under a book that is not part of it. */
  gap: number;
  /** Height of what comes before the first row. */
  offset: number;
  width: number;
  /** Room at each side of the rows. */
  inset: number;
}

/** Position in the list of the books a box touches, in order. */
export function booksInBox(box: Box, { count, columns, rowHeight, gap, offset, width, inset }: GridGeometry): number[] {
  const stride = (width - inset * 2 + gap) / columns;
  const touched: number[] = [];
  const firstRow = Math.max(0, Math.floor((box.top - offset + (columns > 1 ? gap : 0)) / rowHeight));
  const lastRow = Math.min(Math.ceil(count / columns) - 1, Math.floor((box.bottom - offset) / rowHeight));
  for (let row = firstRow; row <= lastRow; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const index = row * columns + column;
      const left = inset + column * stride;
      if (index < count && box.right >= left && box.left <= left + stride - gap) touched.push(index);
    }
  }
  return touched;
}

/** The book a key goes to, or null when the key is not one that moves. */
export function indexAfterKey(key: string, index: number, { count, columns, rowsInSight }: { count: number; columns: number; rowsInSight: number }): number | null {
  if (count === 0) return null;
  const last = count - 1;
  if (key === "Home") return 0;
  if (key === "End") return last;
  const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns, PageDown: columns * rowsInSight, PageUp: -columns * rowsInSight }[key];
  if (step === undefined || (columns === 1 && (key === "ArrowRight" || key === "ArrowLeft"))) return null;
  if (index < 0) return 0;
  const next = index + step;
  if (Math.abs(step) === 1) return Math.max(0, Math.min(last, next));
  // Up and down keep the column; below a short last row there is still its last book.
  if (next < 0) return key === "PageUp" ? index % columns : index;
  if (next > last) return Math.floor(last / columns) > Math.floor(index / columns) ? Math.min(last, Math.floor(last / columns) * columns + (index % columns)) : index;
  return next;
}
