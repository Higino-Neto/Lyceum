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
}

export interface SaveCopyRequest extends BookPdfRequest {
  /** "original": the file as it is. */
  format: "pdf" | "original";
  name: string;
  folder: string;
  title?: string;
  author?: string;
}

export type SaveCopyResult = { success: true; filePath: string } | { success: false; error: string };
