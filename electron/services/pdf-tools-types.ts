import type { PagesPerSheet, PrintSize } from "../../src/core/pdf/print";
/** Renderer-facing contract of the PDF tools (types only, safe to import from the preload). */

import type { ExerciseAnalysis } from "../../src/core/pdf/exercise-detection";

export type { ExerciseAnalysis };

export type ImagePageSize = "image" | "A4" | "Letter";

export interface BuildPdfPage {
  /** Absolute path of the PDF or image the page comes from. */
  source: string;
  kind: "pdf" | "image";
  /** Zero-based page index inside a PDF source. */
  pageIndex?: number;
  /** Extra clockwise rotation applied on top of the page's own rotation. */
  rotation: 0 | 90 | 180 | 270;
}

export interface BuildPdfInput {
  pages: BuildPdfPage[];
  outputPath: string;
  /** Page size used for image pages ("image" keeps the picture's own size). */
  imagePageSize?: ImagePageSize;
  /** Margin in millimetres around images on fixed page sizes. */
  marginMm?: number;
  title?: string;
  author?: string;
}

export interface ImagesToCbzInput {
  imagePaths: string[];
  outputPath: string;
  title?: string;
  author?: string;
}

/** A box on a page as shown, in fractions from its top left corner. */
export interface MarkRect { left: number; top: number; width: number; height: number }

export interface PdfMark {
  /** 1-based. */
  page: number;
  /** "#rrggbb" */
  color: string;
  rects: MarkRect[];
  /** What was written about the passage. */
  note?: string;
}

export interface MarkPdfInput {
  source: string;
  outputPath: string;
  title?: string;
  author?: string;
  marks: PdfMark[];
  /** Printed over every page; dark ones turn the ink light. Null takes away what was printed before. */
  paper?: { color: string; dark: boolean } | null;
  /** The colour the pages themselves have, turned to white first. */
  bleach?: { color: string; dark: boolean };
  /** Marks go in a layer of this name, so that Lyceum, which has them too, can leave it out. */
  marksLayer?: string;
  /** Layer of marks saved before in this file, taken out first. */
  dropLayer?: string;
}

export interface PrintNote { page: number; color: string; text: string }

export interface ImposePdfInput {
  source: string;
  outputPath: string;
  /** 1-based, in the order they are printed. */
  pages: number[];
  perSheet: PagesPerSheet;
  paperSize: PrintSize;
  /** Written at the foot of their pages. */
  notes?: PrintNote[];
  gray?: boolean;
}

export interface PdfToolResult {
  outputPath: string;
  fileSize: number;
  pageCount: number;
}

export interface PdfToolInfo {
  pageCount: number;
  title?: string;
  fileSize: number;
}

export type PdfToolRequest =
  | { operation: "build-pdf"; input: BuildPdfInput }
  | { operation: "images-to-cbz"; input: ImagesToCbzInput }
  | { operation: "mark-pdf"; input: MarkPdfInput }
  | { operation: "impose-pdf"; input: ImposePdfInput }
  | { operation: "info"; input: { filePath: string } }
  | { operation: "thumbnails"; input: { filePath: string; pages: number[]; maxDimension?: number } }
  | { operation: "analyze-exercises"; input: { filePath: string } };

export type PdfToolThumbnail = { page: number; dataUrl: string; width: number; height: number };

export type PdfToolResponse =
  | { operation: "result"; result: PdfToolResult }
  | { operation: "info"; info: PdfToolInfo }
  | { operation: "thumbnails"; thumbnails: PdfToolThumbnail[] }
  | { operation: "exercises"; analysis: ExerciseAnalysis };

/** Requests the renderer may run (the read-only operations have their own channels). */
export type ToolRunRequest = Exclude<PdfToolRequest, { operation: "info" } | { operation: "thumbnails" } | { operation: "analyze-exercises" } | { operation: "mark-pdf" } | { operation: "impose-pdf" }>;

export type ToolFileKind = "images" | "pdf" | "books" | "builder";

export interface ToolPickedFile {
  path: string;
  name: string;
  extension: string;
  size: number;
}

export const PDF_TOOL_IMAGE_EXTENSIONS = ["jpg", "jpeg", "png", "webp", "gif", "bmp", "tif", "tiff", "avif"];
