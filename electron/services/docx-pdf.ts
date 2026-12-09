/**
 * Word document → PDF with the document's own layout: page size, margins,
 * columns, sections, headers and footers, paginated by Chromium. The DOCX is
 * converted in the processing worker (it can take seconds on big files); this
 * module only prints the prepared HTML and finishes the PDF.
 */
import electron from "electron";
import fs from "node:fs";
import path from "node:path";
import type { DocxPrintPreparation } from "../../src/lib/lyceum/importers/docxImporter";
import { prepareDocxPrintInWorker } from "../workers/processingClient";
import { isPathWithin } from "./file-service";
import { ElectronPdfRenderer } from "../infrastructure/electron-pdf-renderer";
import { printDocxHtmlToPdf } from "../../src/lib/lyceum/render/printBook";

const { app } = electron;
const pdfRenderer = new ElectronPdfRenderer();

export interface DocxPdfResult {
  pageCount: number;
  preparation: DocxPrintPreparation;
}

function abortError() {
  return new DOMException("Conversao cancelada", "AbortError");
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw abortError();
}

/**
 * Converts `sourcePath` (.docx) to a PDF at `outputPath`. Throws an
 * AbortError when `signal` fires.
 */
export async function convertDocxToPdf(
  sourcePath: string,
  outputPath: string,
  options: { signal?: AbortSignal; onProgress?: (progress: number, message?: string) => void } = {},
): Promise<DocxPdfResult> {
  const { signal, onProgress } = options;
  const tempBase = path.join(app.getPath("temp"), "lyceum-print");
  await fs.promises.mkdir(tempBase, { recursive: true });
  const tempRoot = await fs.promises.mkdtemp(path.join(tempBase, "docx-"));
  const htmlPath = path.join(tempRoot, "document.html");
  try {
    throwIfAborted(signal);
    const preparation = await prepareDocxPrintInWorker({ sourcePath, htmlPath }, {
      signal,
      onProgress: (progress, message) => onProgress?.(progress * 0.6, message),
    });
    throwIfAborted(signal);
    onProgress?.(0.65, "Paginando o documento");
    const pageCount = await printPreparedDocx(htmlPath, outputPath, preparation, signal);
    onProgress?.(1, "PDF pronto");
    return { pageCount, preparation };
  } finally {
    if (isPathWithin(tempBase, tempRoot)) {
      await fs.promises.rm(tempRoot, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

function printPreparedDocx(htmlPath: string, outputPath: string, preparation: DocxPrintPreparation, signal?: AbortSignal): Promise<number> {
  return printDocxHtmlToPdf(pdfRenderer, htmlPath, outputPath, preparation, signal);
}
