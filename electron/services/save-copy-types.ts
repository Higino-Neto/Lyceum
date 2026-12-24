import type { MarkPdfInput, PdfMark } from "./pdf-tools-types";

export interface SaveCopyRequest {
  fileHash: string;
  filePath?: string;
  /** "original": the file as it is. */
  format: "pdf" | "original";
  name: string;
  folder: string;
  /** Pages set by Lyceum, for a book that is not a PDF. */
  pagesFile?: string | null;
  /** The PDF with what was drawn or written on it. */
  edited?: Uint8Array | null;
  marks: PdfMark[];
  paper?: MarkPdfInput["paper"] | null;
  title?: string;
  author?: string;
}

export type SaveCopyResult = { success: true; filePath: string } | { success: false; error: string };
