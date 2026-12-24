/** Paper to print on, in points, upright. */
export const PRINT_SIZES = { a4: [595.28, 841.89], letter: [612, 792], a5: [419.53, 595.28] } as const;
export type PrintSize = keyof typeof PRINT_SIZES;
export type PagesPerSheet = 1 | 2 | 4;
/** "book": the back is read turning it as in a book; "notepad": turning it up. */
export type Duplex = "none" | "book" | "notepad";

export function sheetsNeeded(pages: number, perSheet: PagesPerSheet, duplex: Duplex): number {
  return Math.ceil(Math.ceil(pages / perSheet) / (duplex === "none" ? 1 : 2));
}

/** The edge of the sheet a printer turns it on. Two pages side by side lie on their side. */
export function duplexEdge(duplex: Duplex, perSheet: PagesPerSheet): "long" | "short" | null {
  if (duplex === "none") return null;
  return (duplex === "book") === (perSheet !== 2) ? "long" : "short";
}
