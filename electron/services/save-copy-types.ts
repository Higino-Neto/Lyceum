import type { MarkPdfInput, PdfMark } from "./pdf-tools-types";

/** A book as a PDF, with what the reader put on it. */
export interface BookPdfRequest {
  fileHash: string;
  filePath?: string;
  /** Pages set by Lyceum, for a book that is not a PDF. */
  pagesFile?: string | null;
  /** The PDF with what was drawn or written on it. */
  edited?: Uint8Array | null;
  marks: PdfMark[];
  /** Null takes away what Lyceum printed before; absent leaves it as it is. */
  paper?: MarkPdfInput["paper"];
  bleach?: MarkPdfInput["bleach"];
  /** Marks saved over the book before: the app has them, and prints them again if asked. */
  dropLayer?: string;
}

export interface SaveCopyRequest extends BookPdfRequest {
  /** "original": the file as it is. */
  format: "pdf" | "original";
  /** Written over the book itself, a PDF; name and folder stay. */
  replace?: boolean;
  marksLayer?: string;
  name: string;
  folder: string;
  title?: string;
  author?: string;
}

export type SaveCopyResult = { success: true; filePath: string; /** Of the book now, when it was written over. */ fileHash?: string } | { success: false; error: string };

/** A book written over is another file: what belonged to one hash belongs to the other. */
export interface BookFileReplaced {
  from: string;
  to: string;
  /** Layer with the marks the reader sees already; absent when the pages did not change. */
  marksLayer?: string | null;
}
