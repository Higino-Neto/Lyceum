import type { CoverCrop } from "../../src/core/library/coverCrop";
import type { BookFormat, ExportReport, ImportReport, LyceumBookMetadata, LyceumConversionOptions } from "../../src/lib/lyceum";
import type { EditableBookMetadata, FileMetadataUpdateResult } from "../../src/lib/lyceum/metadata/fileMetadata";
import type { BookFileType, EmbeddedBookMetadata } from "../services/document-processing";
import type { PdfToolRequest, PdfToolResponse } from "../services/pdf-tools-types";
import type { OutputPreviewExportInput, OutputPreviewExportResult } from "../services/output-preview-export";
import type { PrepareLearningInput, PrepareLearningResult } from "../../src/lib/lyceum/linguistic/prepare";

export type { PdfToolRequest, PdfToolResponse, PdfToolThumbnail } from "../services/pdf-tools-types";

export type WorkerTaskKind =
  | "ping"
  | "hash-file"
  | "find-file-by-hash"
  | "count-pages"
  | "find-isbn"
  | "own-cover"
  | "inspect-book"
  | "generate-thumbnail"
  | "convert-via-lyceum"
  | "convert-pdf-to-epub"
  | "convert-epub-to-pdf"
  | "extract-vocabulary"
  | "write-book-metadata"
  | "apply-book-cover"
  | "prepare-cover-image"
  | "validate-azw3"
  | "build-apnx"
  | "estimate-converted-size"
  | "inspect-kindle-book"
  | "pdf-tool"
  | "output-preview-export"
  | "prepare-learning-document"
  | "prepare-docx-print";

export interface WorkerRequest<T = unknown> {
  requestId: string;
  kind: WorkerTaskKind;
  payload: T;
}

export interface WorkerSuccess<T = unknown> {
  type: "result";
  requestId: string;
  success: true;
  value: T;
}

export interface WorkerFailure {
  type: "result";
  requestId: string;
  success: false;
  error: string;
  stack?: string;
}

export interface WorkerReady { type: "ready"; workerId: number }
export interface WorkerProgress { type: "progress"; requestId: string; progress: number; message?: string }
export type WorkerResponse<T = unknown> = WorkerReady | WorkerProgress | WorkerSuccess<T> | WorkerFailure;

export interface HashFileResult { fileHash: string; fileSize: number; buffer?: ArrayBuffer }
export interface InspectBookResult extends HashFileResult {
  thumbnailPath?: string;
  numPages?: number;
  metadata?: EmbeddedBookMetadata;
}

export interface ConvertViaLyceumWorkerInput {
  sourcePath: string;
  sourceFormat: BookFormat;
  targetFormat: BookFormat;
  packageRoot: string;
  outputPath: string;
  metadata?: Partial<LyceumBookMetadata>;
  pdfImageTempDir?: string;
  thumbnailsDir?: string;
  conversionOptions?: LyceumConversionOptions;
}

export interface ConversionRequestOptions {
  jobId?: string;
  conversionOptions?: LyceumConversionOptions;
  outputDirectory?: string;
  /** Name chosen by the user for the converted file (extension optional). */
  outputFileName?: string;
}

/**
 * Report fields the main process reads. Each task returns its own report
 * (flattened Lyceum stats, pdf-to-epub or epub-to-pdf report); extra fields are
 * passed through to the renderer.
 */
export interface WorkerConversionReport {
  warnings?: string[];
  pageCount?: number;
  sectionCount?: number;
}

export interface FileConversionWorkerResult {
  outputPath: string;
  fileHash: string;
  fileSize: number;
  thumbnailPath?: string;
  numPages?: number;
  /** Flattened stats + warnings, or a pdf-to-epub ConversionReport, depending on the task. */
  report: WorkerConversionReport;
  packageRoot?: string;
  importReport?: ImportReport;
  exportReport?: ExportReport;
}

export interface MetadataMutationWorkerResult {
  fileResult: FileMetadataUpdateResult;
  /** What the file says after the change. */
  embedded?: EditableBookMetadata;
  fileHash?: string;
  fileSize?: number;
  thumbnailPath?: string;
  numPages?: number;
}

export interface WorkerTaskPayloads {
  ping: Record<string, never>;
  "hash-file": { filePath: string; includeBuffer?: boolean };
  "find-file-by-hash": { fileHash: string; searchPaths: string[]; fileSize?: number };
  "count-pages": { filePath: string };
  "find-isbn": { filePath: string; fileType: string | null };
  "own-cover": { filePath: string; fileType: string; outputPath: string };
  "inspect-book": {
    filePath: string;
    fileType: BookFileType;
    thumbnailsDir?: string;
    includeBuffer?: boolean;
    includeMetadata?: boolean;
    includeThumbnail?: boolean;
    force?: boolean;
  };
  "generate-thumbnail": { filePath: string; fileHash: string; thumbnailsDir: string; fileType: BookFileType; force?: boolean; firstPage?: boolean };
  "convert-via-lyceum": ConvertViaLyceumWorkerInput;
  "convert-pdf-to-epub": {
    sourcePath: string;
    outputPath: string;
    thumbnailsDir: string;
    pdfImageTempDir: string;
    metadata?: { title?: string; author?: string; language?: string; publisher?: string; description?: string };
  };
  "convert-epub-to-pdf": {
    sourcePath: string;
    outputPath: string;
    thumbnailsDir: string;
    metadata?: { title?: string; author?: string };
  };
  "extract-vocabulary": { filePath: string };
  "write-book-metadata": { filePath: string; fileType?: string | null; metadata: EditableBookMetadata; backupPath: string };
  "apply-book-cover": {
    filePath: string;
    fileType?: string | null;
    imagePath: string;
    /** The part of the image to use; without one a PDF takes what fills its page. */
    crop?: CoverCrop;
    mode: import("../../src/core/library/coverCrop").CoverMode;
    metadata: EditableBookMetadata;
    thumbnailsDir: string;
    currentFileHash?: string;
  };
  "prepare-cover-image": { sourcePath: string; outputPath: string };
  "validate-azw3": { filePath: string };
  "build-apnx": {
    filePath: string;
    outputPath?: string;
    pageNumbers?: LyceumConversionOptions["pageNumbers"];
    printPageCount?: number;
    markedPages?: number;
    charsPerPage?: number;
  };
  "estimate-converted-size": { filePath: string; sourceFormat: string; conversionOptions?: LyceumConversionOptions };
  "inspect-kindle-book": import("../services/kindle-book-inspector").InspectKindleBookInput;
  "pdf-tool": PdfToolRequest;
  "output-preview-export": Omit<OutputPreviewExportInput, "renderImageAsset">;
  "prepare-learning-document": Omit<PrepareLearningInput, "onProgress">;
  "prepare-docx-print": { sourcePath: string; htmlPath: string };
}

export interface WorkerTaskResults {
  ping: { pong: true; pid: number };
  "hash-file": HashFileResult;
  "find-file-by-hash": { filePath?: string };
  "count-pages": { pages: number | null };
  "find-isbn": { isbn: string | null };
  "own-cover": { written: boolean };
  "inspect-book": InspectBookResult;
  "generate-thumbnail": { thumbnailPath?: string };
  "convert-via-lyceum": FileConversionWorkerResult;
  "convert-pdf-to-epub": FileConversionWorkerResult;
  "convert-epub-to-pdf": FileConversionWorkerResult;
  "extract-vocabulary": { words: Array<{ word: string; count: number }> };
  "write-book-metadata": MetadataMutationWorkerResult;
  "apply-book-cover": MetadataMutationWorkerResult;
  "prepare-cover-image": { outputPath: string };
  "validate-azw3": { valid: boolean; errors: string[]; warnings: string[] };
  "build-apnx": { written: boolean; apnxPath?: string; pageCount: number; reason?: string };
  "estimate-converted-size": { bytes: number | null };
  "inspect-kindle-book": import("../services/kindle-book-inspector").InspectKindleBookResult;
  "pdf-tool": PdfToolResponse;
  "output-preview-export": OutputPreviewExportResult;
  "prepare-learning-document": PrepareLearningResult;
  "prepare-docx-print": import("../../src/lib/lyceum/importers/docxImporter").DocxPrintPreparation;
}
