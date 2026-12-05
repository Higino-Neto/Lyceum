/**
 * Word document → PDF with the document's own layout: page size, margins,
 * columns, sections, headers and footers, paginated by Chromium. The DOCX is
 * converted in the processing worker (it can take seconds on big files); this
 * module only prints the prepared HTML and finishes the PDF.
 */
import electron from "electron";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { DocxPrintPreparation } from "../../src/lib/lyceum/importers/docxImporter";
import type { PrintTemplates } from "../../src/lib/lyceum/docx";
import { prepareDocxPrintInWorker } from "../workers/processingClient";
import { isPathWithin } from "./file-service";
import { disposeWindow } from "./offscreen-window";
import { finishPdf } from "./docx-pdf-finish";

const { app, BrowserWindow } = electron;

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

const EMPTY_TEMPLATE = "<span></span>";

function hasTemplates(templates: PrintTemplates | undefined) {
  return Boolean(templates?.header || templates?.footer);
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

async function printPreparedDocx(htmlPath: string, outputPath: string, preparation: DocxPrintPreparation, signal?: AbortSignal): Promise<number> {
  const printer = new BrowserWindow({
    show: false,
    backgroundColor: "#ffffff",
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, javascript: true },
  });
  const abortPrinter = () => {
    if (!printer.isDestroyed()) printer.destroy();
  };
  signal?.addEventListener("abort", abortPrinter, { once: true });
  try {
    await printer.loadURL(pathToFileURL(htmlPath).href);
    throwIfAborted(signal);
    await printer.webContents.executeJavaScript(`Promise.all([
      document.fonts ? document.fonts.ready : Promise.resolve(),
      ...Array.from(document.images).map((image) => image.complete
        ? Promise.resolve()
        : new Promise((resolve) => {
            image.addEventListener('load', resolve, { once: true });
            image.addEventListener('error', resolve, { once: true });
          }))
    ])`, true);
    throwIfAborted(signal);

    // The same loaded page is printed once per header/footer variant.
    const print = (templates: PrintTemplates | undefined) => printer.webContents.printToPDF({
      printBackground: true,
      preferCSSPageSize: true,
      displayHeaderFooter: hasTemplates(templates),
      headerTemplate: templates?.header || EMPTY_TEMPLATE,
      footerTemplate: templates?.footer || EMPTY_TEMPLATE,
      generateTaggedPDF: true,
      generateDocumentOutline: true,
    });
    const { templates } = preparation;
    // A defined but empty variant (e.g. "different first page" to keep the
    // cover clean) still differs from the default: its pages stay bare.
    const hasVariants = templates.first !== undefined || templates.even !== undefined;
    const printVariant = async (variant: PrintTemplates | undefined) => (hasTemplates(variant) ? print(variant) : new Uint8Array(0));
    let base: Uint8Array;
    const variants: { default?: Uint8Array; first?: Uint8Array; even?: Uint8Array } = {};
    if (!hasVariants) {
      base = await print(templates.default);
    } else {
      base = await print(undefined);
      throwIfAborted(signal);
      if (hasTemplates(templates.default)) variants.default = await print(templates.default);
      if (templates.first !== undefined) variants.first = await printVariant(templates.first);
      if (templates.even !== undefined) variants.even = await printVariant(templates.even);
    }
    throwIfAborted(signal);

    const finished = await finishPdf(base, variants, preparation);
    await fs.promises.mkdir(path.dirname(outputPath), { recursive: true });
    await fs.promises.writeFile(outputPath, finished.bytes);
    return finished.pageCount;
  } catch (error) {
    if (signal?.aborted) throw abortError();
    throw error;
  } finally {
    signal?.removeEventListener("abort", abortPrinter);
    await disposeWindow(printer);
  }
}
