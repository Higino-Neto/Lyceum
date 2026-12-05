/** Book format conversion jobs: output paths, Chromium PDF printing, cancellation and output previews. */
import electron from "electron";
import { pathToFileURL } from "node:url";
import path from "node:path";
import {
  addDocument,
  getDocumentByHash,
  mergeDocuments,
  getDocumentByPath,
} from "../local-database";
import { getPdfPageCount as getPdfPageCountMainThread } from "./document-processing";
import {
  convertViaLyceumInWorker,
  hashFile,
  exportOutputPreviewInWorker,
  runPdfToolInWorker,
} from "../workers/processingClient";
import { sendToMainWindow } from "../app/main-window";
import crypto from "crypto";
import fs from "fs";
import type { BookFormat, LyceumConversionOptions } from "../../src/lib/lyceum";
import type { ConversionRequestOptions } from "../workers/protocol";
import { OutputPreviewService, type OutputPreviewRequest } from "./output-preview";
import { generateThumbnail } from "./thumbnails";

import { copyWindowsMtpBookToTemp } from "./usb-devices";
import { disposeWindow } from "./offscreen-window";
import { THUMBNAILS_DIR, isPathWithin } from "./file-service";

const { app, BrowserWindow } = electron;
const activeConversionControllers = new Map<string, AbortController>();
const knownConversionOutputs = new Map<string, string>();

function throwIfConversionAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException("Conversao cancelada", "AbortError");
}

type LyceumConversionModule = typeof import("../../src/lib/lyceum");

let lyceumConversionModulePromise: Promise<LyceumConversionModule> | null = null;

export function loadLyceumConversionModule(): Promise<LyceumConversionModule> {
  lyceumConversionModulePromise ||= import("../../src/lib/lyceum");
  return lyceumConversionModulePromise;
}

export function createUniqueConvertedEpubPath(pdfPath: string): string {
  const directory = path.dirname(pdfPath);
  const baseName = path.basename(pdfPath, path.extname(pdfPath));
  let candidate = path.join(directory, `${baseName}-convertido.epub`);
  let index = 2;

  while (fs.existsSync(candidate)) {
    candidate = path.join(directory, `${baseName}-convertido-${index}.epub`);
    index += 1;
  }

  return candidate;
}

/** Turns a user-typed file name into a safe base name (no folders, no target extension). */
function sanitizeOutputBaseName(name: string | undefined, targetFormat: string): string | null {
  if (!name) return null;
  // eslint-disable-next-line no-control-regex -- control characters are invalid in file names
  let base = name.trim().replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_");
  const extension = `.${targetFormat}`.toLowerCase();
  if (base.toLowerCase().endsWith(extension)) base = base.slice(0, -extension.length);
  base = base.replace(/[. ]+$/, "").trim().slice(0, 200);
  return base && base !== "." && base !== ".." ? base : null;
}

function createUniqueConvertedPath(sourcePath: string, targetFormat: BookFormat, outputDirectory?: string, outputFileName?: string): string {
  const directory = outputDirectory ? path.resolve(outputDirectory) : path.dirname(sourcePath);
  const customName = sanitizeOutputBaseName(outputFileName, targetFormat);
  if (customName) {
    let candidate = path.join(directory, `${customName}.${targetFormat}`);
    for (let index = 2; fs.existsSync(candidate); index += 1) {
      candidate = path.join(directory, `${customName} (${index}).${targetFormat}`);
    }
    return candidate;
  }
  const baseName = path.basename(sourcePath, path.extname(sourcePath));
  let candidate = path.join(directory, `${baseName}-convertido.${targetFormat}`);
  let index = 2;

  while (fs.existsSync(candidate)) {
    candidate = path.join(directory, `${baseName}-convertido-${index}.${targetFormat}`);
    index += 1;
  }

  return candidate;
}

export function getLyceumPackageRoot(fileHash: string) {
  return path.join(app.getPath("userData"), "lyceum-packages", `${fileHash}.lyceum`);
}

export function createUniqueConvertedPdfPath(epubPath: string): string {
  const directory = path.dirname(epubPath);
  const baseName = path.basename(epubPath, path.extname(epubPath));
  let candidate = path.join(directory, `${baseName}-convertido.pdf`);
  let index = 2;

  while (fs.existsSync(candidate)) {
    candidate = path.join(directory, `${baseName}-convertido-${index}.pdf`);
    index += 1;
  }

  return candidate;
}

async function printHtmlToPdf(htmlPath: string, outputPath: string, options: LyceumConversionOptions = {}, signal?: AbortSignal) {
  const printer = new BrowserWindow({
    show: false,
    backgroundColor: "#ffffff",
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });

  const abortPrinter = () => {
    if (!printer.isDestroyed()) printer.destroy();
  };
  signal?.addEventListener("abort", abortPrinter, { once: true });

  try {
    throwIfConversionAborted(signal);
    await printer.loadURL(pathToFileURL(htmlPath).href);
    throwIfConversionAborted(signal);
    await printer.webContents.executeJavaScript(`Promise.all([
      document.fonts ? document.fonts.ready : Promise.resolve(),
      ...Array.from(document.images).map((image) => image.complete
        ? Promise.resolve()
        : new Promise((resolve) => {
            image.addEventListener('load', resolve, { once: true });
            image.addEventListener('error', resolve, { once: true });
          }))
    ])`, true);
    const pdf = await printer.webContents.printToPDF({
      printBackground: true,
      preferCSSPageSize: true,
      displayHeaderFooter: false,
      landscape: false,
      pageSize: options.pdfPageSize || "A4",
      generateTaggedPDF: true,
      generateDocumentOutline: options.pdfGenerateOutline !== false,
    });
    throwIfConversionAborted(signal);
    await fs.promises.mkdir(path.dirname(outputPath), { recursive: true });
    await fs.promises.writeFile(outputPath, pdf);
  } catch (error) {
    if (signal?.aborted) throw new DOMException("Conversao cancelada", "AbortError");
    throw error;
  } finally {
    signal?.removeEventListener("abort", abortPrinter);
    await disposeWindow(printer);
  }
}

export async function convertTextualToPdfWithChromium(
  payload: Parameters<typeof convertViaLyceumInWorker>[0],
  signal?: AbortSignal,
  onProgress?: (progress: number, message?: string) => void,
) {
  const tempBase = path.join(app.getPath("temp"), "lyceum-print");
  await fs.promises.mkdir(tempBase, { recursive: true });
  const tempRoot = await fs.promises.mkdtemp(path.join(tempBase, "job-"));
  const htmlPath = path.join(tempRoot, "book.html");

  try {
    throwIfConversionAborted(signal);
    const prepared = await convertViaLyceumInWorker({
      ...payload,
      targetFormat: "html",
      outputPath: htmlPath,
      thumbnailsDir: undefined,
      conversionOptions: {
        ...payload.conversionOptions,
        htmlIncludeToc: false,
      },
    }, { signal, onProgress: (progress, message) => onProgress?.(progress * 0.7, message) });
    onProgress?.(0.76, "Paginando HTML no Chromium");
    await printHtmlToPdf(htmlPath, payload.outputPath, payload.conversionOptions, signal);
    onProgress?.(0.9, "Validando PDF gerado");
    throwIfConversionAborted(signal);
    const [hashed, pageCount] = await Promise.all([
      hashFile(payload.outputPath),
      getPdfPageCountMainThread(payload.outputPath, "[Chromium PDF]"),
    ]);
    const thumbnailPath = payload.thumbnailsDir
      ? await generateThumbnail(payload.outputPath, hashed.fileHash, false, "pdf")
      : null;
    const rendererWarning = "PDF paginado pelo Chromium com CSS, fontes, imagens e fundos preservados.";
    return {
      ...prepared,
      outputPath: payload.outputPath,
      ...hashed,
      thumbnailPath: thumbnailPath || undefined,
      numPages: pageCount,
      exportReport: {
        ...prepared.exportReport,
        outputFormat: "pdf" as const,
        warnings: [...(prepared.exportReport?.warnings || []), rendererWarning],
        stats: {
          ...(prepared.exportReport?.stats || {}),
          pageCount,
          renderer: "chromium",
          printBackground: true,
          fidelityMode: "browser-paginated",
        },
      },
      report: {
        ...prepared.report,
        pageCount,
        renderer: "chromium",
        printBackground: true,
        fidelityMode: "browser-paginated",
        warnings: [...(prepared.report?.warnings || []), rendererWarning],
      },
    };
  } finally {
    if (isPathWithin(tempBase, tempRoot)) {
      await fs.promises.rm(tempRoot, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

/** Formats whose PDF is paginated by Chromium from the book's HTML. */
const CHROMIUM_PDF_SOURCES: BookFormat[] = ["epub", "html", "txt", "mobi", "azw", "azw3", "prc", "fb2"];

export function shouldUseChromiumPdf(sourceFormat: BookFormat, targetFormat: BookFormat) {
  return targetFormat === "pdf" && CHROMIUM_PDF_SOURCES.includes(sourceFormat);
}

/** Word documents keep their own page layout in PDF (see docx-pdf.ts). */
export function shouldUseDocxPdf(sourceFormat: BookFormat, targetFormat: BookFormat) {
  return targetFormat === "pdf" && sourceFormat === "docx";
}

/**
 * Word → PDF with the document's own layout, returning the same result shape
 * as the other conversions.
 */
export async function convertDocxToPdfConversion(
  payload: Parameters<typeof convertViaLyceumInWorker>[0],
  signal?: AbortSignal,
  onProgress?: (progress: number, message?: string) => void,
) {
  const { convertDocxToPdf } = await import("./docx-pdf");
  const { pageCount, preparation } = await convertDocxToPdf(payload.sourcePath, payload.outputPath, {
    signal,
    onProgress: (progress, message) => onProgress?.(progress * 0.92, message),
  });
  throwIfConversionAborted(signal);
  onProgress?.(0.94, "Validando PDF gerado");
  const hashed = await hashFile(payload.outputPath);
  const thumbnailPath = payload.thumbnailsDir
    ? await generateThumbnail(payload.outputPath, hashed.fileHash, false, "pdf")
    : null;
  const stats = { ...preparation.stats, pageCount, renderer: "chromium", fidelityMode: "word-layout" };
  return {
    outputPath: payload.outputPath,
    ...hashed,
    thumbnailPath: thumbnailPath || undefined,
    numPages: pageCount,
    packageRoot: undefined as string | undefined,
    report: { ...stats, warnings: preparation.warnings },
    exportReport: {
      outputFormat: "pdf" as const,
      warnings: preparation.warnings,
      stats,
    },
  };
}

/**
 * A converted file is another format of the book it came from: attach it to
 * that book so the library shows one book with every format instead of a
 * loose duplicate. Outputs already grouped elsewhere are left alone.
 */
export function attachConversionOutput(
  source: { fileHash: string; bookId?: string | null },
  outputHash: string,
) {
  const output = getDocumentByHash(outputHash);
  if (!output || output.fileHash === source.fileHash || output.bookId) return;
  mergeDocuments([source.fileHash, outputHash], source.bookId || `local-${crypto.randomUUID()}`);
}

export async function runGenericDocumentConversion(
  fileHash: string,
  targetFormat: BookFormat,
  requestOptions: ConversionRequestOptions = {},
  signal?: AbortSignal,
  onProgress?: (progress: number, message?: string) => void,
) {
  let outputPath: string | undefined;
  try {
    throwIfConversionAborted(signal);
    const { inferBookFormatFromPath } = await loadLyceumConversionModule();
    const doc = getDocumentByHash(fileHash);

    if (!doc || !doc.filePath) {
      return { success: false, error: "Livro nao encontrado na biblioteca" };
    }

    const sourceFormat = inferBookFormatFromPath(doc.filePath) || doc.fileType;
    if (sourceFormat === targetFormat) {
      return { success: false, error: "O formato de origem e destino sao iguais" };
    }

    if (!fs.existsSync(doc.filePath)) {
      return { success: false, error: "Arquivo de origem nao encontrado no disco" };
    }

    outputPath = createUniqueConvertedPath(doc.filePath, targetFormat, requestOptions.outputDirectory, requestOptions.outputFileName);
    const conversionPayload = {
      sourcePath: doc.filePath,
      sourceFormat,
      targetFormat,
      packageRoot: getLyceumPackageRoot(fileHash),
      outputPath,
      metadata: {
        title: doc.title ? path.basename(doc.title, path.extname(doc.title)) : path.basename(doc.filePath, path.extname(doc.filePath)),
        author: doc.author || undefined,
        language: doc.language || undefined, // the source file's own language wins
        publisher: doc.publisher || undefined,
        description: doc.description || undefined,
        publishDate: doc.publishDate || undefined,
        identifier: doc.identifier || undefined,
        asin: doc.asin || undefined,
        subject: doc.subject || undefined,
        series: doc.series || undefined,
        seriesIndex: doc.seriesIndex || undefined,
        authorSort: doc.authorSort || undefined,
        titleSort: doc.titleSort || undefined,
      },
      pdfImageTempDir: sourceFormat === "pdf"
        ? path.join(app.getPath("temp"), "lyceum-pdf-to-epub-images", fileHash)
        : undefined,
      thumbnailsDir: THUMBNAILS_DIR(),
      conversionOptions: requestOptions.conversionOptions,
    };
    const converted = shouldUseDocxPdf(sourceFormat, targetFormat)
      ? await convertDocxToPdfConversion(conversionPayload, signal, onProgress)
      : shouldUseChromiumPdf(sourceFormat, targetFormat)
        ? await convertTextualToPdfWithChromium(conversionPayload, signal, onProgress)
        : await convertViaLyceumInWorker(conversionPayload, { signal, onProgress });
    throwIfConversionAborted(signal);

    const outputHash = converted.fileHash;
    const existing = getDocumentByHash(outputHash) || getDocumentByPath(outputPath);
    const outputFileType = targetFormat;
    const thumbnailPath = converted.thumbnailPath || null;
    const numPages = converted.numPages || 1;

    if (!existing) {
      addDocument(
        path.basename(outputPath, path.extname(outputPath)),
        outputPath,
        outputHash,
        thumbnailPath || undefined,
        numPages || 1,
        outputFileType,
        doc.isSynced ? 1 : 0,
      );
    }

    attachConversionOutput(doc, outputHash);

    sendToMainWindow("library:updated");
    knownConversionOutputs.set(path.resolve(outputPath), outputHash);

    return {
      success: true,
      outputPath,
      fileHash: outputHash,
      fileSize: converted.fileSize,
      thumbnailPath: thumbnailPath || undefined,
      packageRoot: converted.packageRoot,
      report: converted.report,
    };
  } catch (error) {
    if (signal?.aborted) {
      if (outputPath) await fs.promises.rm(outputPath, { force: true }).catch(() => undefined);
      return { success: false, canceled: true, error: "Conversao cancelada" };
    }
    console.error("[conversion:run] Error:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Erro ao converter livro",
    };
  }
}

export async function runGenericFileConversion(
  sourcePath: string,
  targetFormat: BookFormat,
  requestOptions: ConversionRequestOptions = {},
  signal?: AbortSignal,
  onProgress?: (progress: number, message?: string) => void,
) {
  let outputPath: string | undefined;
  try {
    throwIfConversionAborted(signal);
    const { inferBookFormatFromPath } = await loadLyceumConversionModule();
    const localPath = sourcePath.startsWith("::")
      ? await copyWindowsMtpBookToTemp(sourcePath)
      : sourcePath;

    if (!localPath) {
      return { success: false, error: "Nao foi possivel acessar o arquivo de origem" };
    }

    if (!fs.existsSync(localPath)) {
      return { success: false, error: "Arquivo de origem nao encontrado no disco" };
    }

    const sourceFormat = inferBookFormatFromPath(localPath);
    if (!sourceFormat) {
      return { success: false, error: "Formato de origem nao suportado" };
    }

    if (sourceFormat === targetFormat) {
      return { success: false, error: "O formato de origem e destino sao iguais" };
    }

    const { fileHash: sourceHash } = await hashFile(localPath);
    const sourceTitle = path.basename(localPath, path.extname(localPath));
    // Files picked from disk are not in the library: carry the metadata embedded in the file itself.
    const { readBookMetadataFromFile } = await import("./book-file-metadata");
    const embedded = await readBookMetadataFromFile(localPath, sourceFormat);
    outputPath = createUniqueConvertedPath(localPath, targetFormat, requestOptions.outputDirectory, requestOptions.outputFileName);
    const conversionPayload = {
      sourcePath: localPath,
      sourceFormat,
      targetFormat,
      packageRoot: getLyceumPackageRoot(sourceHash),
      outputPath,
      metadata: {
        ...embedded,
        title: embedded.title || sourceTitle,
        language: embedded.language || undefined,
      },
      pdfImageTempDir: sourceFormat === "pdf"
        ? path.join(app.getPath("temp"), "lyceum-pdf-to-epub-images", sourceHash)
        : undefined,
      thumbnailsDir: THUMBNAILS_DIR(),
      conversionOptions: requestOptions.conversionOptions,
    };
    const converted = shouldUseDocxPdf(sourceFormat, targetFormat)
      ? await convertDocxToPdfConversion(conversionPayload, signal, onProgress)
      : shouldUseChromiumPdf(sourceFormat, targetFormat)
        ? await convertTextualToPdfWithChromium(conversionPayload, signal, onProgress)
        : await convertViaLyceumInWorker(conversionPayload, { signal, onProgress });
    throwIfConversionAborted(signal);

    const outputHash = converted.fileHash;
    const existing = getDocumentByHash(outputHash) || getDocumentByPath(outputPath);
    const thumbnailPath = converted.thumbnailPath || null;
    const numPages = converted.numPages || 1;

    if (!existing) {
      addDocument(
        path.basename(outputPath, path.extname(outputPath)),
        outputPath,
        outputHash,
        thumbnailPath || undefined,
        numPages || 1,
        targetFormat,
        0,
      );
    }

    sendToMainWindow("library:updated");
    knownConversionOutputs.set(path.resolve(outputPath), outputHash);

    return {
      success: true,
      outputPath,
      fileHash: outputHash,
      fileSize: converted.fileSize,
      thumbnailPath: thumbnailPath || undefined,
      packageRoot: converted.packageRoot,
      report: converted.report,
    };
  } catch (error) {
    if (signal?.aborted) {
      if (outputPath) await fs.promises.rm(outputPath, { force: true }).catch(() => undefined);
      return { success: false, canceled: true, error: "Conversao cancelada" };
    }
    console.error("[conversion:run-file] Error:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Erro ao converter arquivo",
    };
  }
}

/** Aborts a running conversion; false when no job has that id. */
export function cancelConversionJob(jobId: string): boolean {
  const controller = activeConversionControllers.get(jobId);
  controller?.abort();
  return Boolean(controller);
}

/** Only files this session produced may be deleted through "conversion:delete-output". */
export function isConversionOutputOfSession(resolvedPath: string, outputHash: string): boolean {
  return knownConversionOutputs.get(resolvedPath) === outputHash;
}

export function forgetConversionOutput(resolvedPath: string): void {
  knownConversionOutputs.delete(resolvedPath);
}

export async function runTrackedConversion<T>(
  jobId: string | undefined,
  action: (signal?: AbortSignal) => Promise<T>,
) {
  if (!jobId) return action();
  if (activeConversionControllers.has(jobId)) {
    return { success: false, error: "Esta conversao ja esta em andamento" } as T;
  }
  const controller = new AbortController();
  activeConversionControllers.set(jobId, controller);
  try {
    return await action(controller.signal);
  } finally {
    if (activeConversionControllers.get(jobId) === controller) {
      activeConversionControllers.delete(jobId);
    }
  }
}

let outputPreviewService: OutputPreviewService | null = null;
let outputPreviewSessionReady = false;

function getOutputPreviewService() {
  outputPreviewService ||= new OutputPreviewService({
    tempRoot: app.getPath("temp"),
    exportSlice: (input) => exportOutputPreviewInWorker(input),
    printHtmlToPdf: (htmlPath, outputPath, options) => printHtmlToPdf(htmlPath, outputPath, options),
    renderPdfPage: async (pdfPath, pageNumber) => {
      const response = await runPdfToolInWorker({ operation: "thumbnails", input: { filePath: pdfPath, pages: [pageNumber], maxDimension: 1600 } });
      const thumb = response.operation === "thumbnails" ? response.thumbnails[0] : undefined;
      return thumb ? { dataUrl: thumb.dataUrl, width: thumb.width, height: thumb.height } : null;
    },
    createWindow: (options) => new BrowserWindow(options),
    previewSession: () => {
      // Book content is rendered offline: anything that is not a local file is blocked.
      const previewSession = electron.session.fromPartition("lyceum-output-preview");
      if (!outputPreviewSessionReady) {
        outputPreviewSessionReady = true;
        previewSession.webRequest.onBeforeRequest((details, callback) => {
          callback({ cancel: !/^(file|data|blob):/i.test(details.url) });
        });
      }
      return previewSession;
    },
  });
  return outputPreviewService;
}

export async function runOutputPreview(sourcePath: string, sourceFormat: BookFormat, request: OutputPreviewRequest) {
  try {
    const safeRequest: OutputPreviewRequest = {
      targetFormat: request?.targetFormat,
      conversionOptions: request?.conversionOptions,
      segmentIndex: Math.max(0, Math.floor(Number(request?.segmentIndex) || 0)),
      page: Math.max(1, Math.floor(Number(request?.page) || 1)),
      measureOnly: request?.measureOnly === true,
    };
    return { success: true, preview: await getOutputPreviewService().render(sourcePath, sourceFormat, safeRequest) };
  } catch (error) {
    console.error("[conversion:output-preview] Error:", error);
    return { success: false, error: error instanceof Error ? error.message : "Erro ao gerar a pre-visualizacao" };
  }
}
