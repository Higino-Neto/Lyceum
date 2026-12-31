/** Makes the file that goes to the e-reader: format, name, page numbers. */
import path from "node:path";
import {
  convertViaLyceumInWorker,
  hashFile,
  validateAzw3InWorker,
  buildApnxInWorker,
  writeBookMetadataInWorker,
} from "../workers/processingClient";
import { KindleEmailError, toKindleSendError } from "./kindle-email";
import type { EditableBookMetadata } from "../../src/lib/lyceum/metadata/fileMetadata";
import fs from "fs";
import type { BookFormat, LyceumConversionOptions } from "../../src/lib/lyceum";
import {
  EMAIL_COMPRESSED_IMAGES,
  planEmailBook,
  planUsbBook,
  type KindleSendError,
} from "../../src/features/kindle/kindleSendPlan";
import { copyWindowsMtpBookToTemp } from "./usb-devices";
import { getLyceumPackageRoot, loadLyceumConversionModule } from "./conversion-service";
import { getUniquePathInDir, isPathWithin } from "./file-service";
import type {
  KindleSendBookInput,
  KindleSendDevice,
  KindleSendOptions,
  KindleSendProgress,
  KindleSendItemResult,
} from "./kindle-send-types";
import electron from "electron";

const { app } = electron;

const LYCEUM_KINDLE_AZW3_PROFILE = "kf8-tbs-20260627";

export function sanitizeKindleFileName(value: string, fallback = "Lyceum Book"): string {
  const clean = value
    .replace(/[\\/:*?"<>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const safe = clean || fallback;
  return safe.length > 120 ? safe.slice(0, 120).trim() : safe;
}

function createKindleOutputName(book: KindleSendBookInput, targetFormat: BookFormat): string {
  const baseTitle = sanitizeKindleFileName(
    book.title || book.fileName || path.basename(book.filePath, path.extname(book.filePath)),
  );
  const author = book.author ? sanitizeKindleFileName(book.author) : "";
  const stem = author ? `${author} - ${baseTitle}` : baseTitle;
  return `${sanitizeKindleFileName(stem)}.${targetFormat}`;
}

function appendKindleOutputSuffix(fileName: string, suffix: string): string {
  const ext = path.extname(fileName);
  const baseName = path.basename(fileName, ext);
  return sanitizeKindleFileName(`${baseName} ${suffix}`) + ext;
}

export async function prepareKindleTransferFile(
  book: KindleSendBookInput,
  device: KindleSendDevice,
  options: KindleSendOptions,
  onProgress?: KindleSendProgress,
  signal?: AbortSignal,
): Promise<{
  success: boolean;
  filePath?: string;
  fileName?: string;
  converted?: boolean;
  sourceFormat?: BookFormat;
  error?: KindleSendError;
  /** APNX sidecar to copy into "<book>.sdr/" on the device. */
  apnxPath?: string;
  pageCount?: number;
  /** Staging folder to delete once the copy is confirmed. */
  tempDir?: string;
}> {
  const {
    inferBookFormatFromPath,
  } = await loadLyceumConversionModule();
  const localPath = book.filePath.startsWith("::")
    ? await copyWindowsMtpBookToTemp(book.filePath)
    : book.filePath;

  if (!localPath || !fs.existsSync(localPath)) {
    return { success: false, error: { code: "source-missing" } };
  }

  const sourceFormat = inferBookFormatFromPath(localPath) || book.fileType || null;
  if (!sourceFormat) {
    return { success: false, error: { code: "unsupported-format" } };
  }

  const plan = planUsbBook(sourceFormat, { convertToAzw3: Boolean(options.convertToAzw3), device: device.kind });
  if (plan.action === "unsupported") {
    return {
      success: false,
      error: { code: plan.reason, params: { format: sourceFormat.toUpperCase() } },
      sourceFormat,
    };
  }

  if (plan.action === "copy") {
    if (sourceFormat === "azw3" && device.kind === "kindle") {
      onProgress?.(0.2, "validating");
      const validation = await validateAzw3InWorker(localPath);
      if (!validation.valid) {
        return {
          success: false,
          error: { code: "invalid-azw3", detail: validation.errors.join("; ") },
          sourceFormat,
        };
      }
    }

    onProgress?.(0.5, "pageNumbers");
    const apnx = device.kind === "kindle" ? await buildDirectCopyApnx(localPath, sourceFormat, book, options) : {};
    return {
      success: true,
      filePath: localPath,
      fileName: createKindleOutputName(book, sourceFormat),
      converted: false,
      sourceFormat,
      ...apnx,
    };
  }

  const { fileHash: sourceHash } = await hashFile(localPath);
  const tempDir = path.join(app.getPath("temp"), "lyceum-kindle-send", sourceHash);
  fs.mkdirSync(tempDir, { recursive: true });

  const kindleIdentity = `LYCEUM-${sourceHash.slice(0, 12)}-${LYCEUM_KINDLE_AZW3_PROFILE}`;
  const outputName = plan.target === "azw3"
    ? appendKindleOutputSuffix(createKindleOutputName(book, "azw3"), `[${LYCEUM_KINDLE_AZW3_PROFILE}-${sourceHash.slice(0, 8)}]`)
    : createKindleOutputName(book, plan.target);
  const outputPath = getUniquePathInDir(tempDir, outputName);
  const title = path.basename(book.title || book.fileName || localPath, path.extname(book.title || book.fileName || localPath));

  onProgress?.(0.05, "converting");
  try {
    await convertViaLyceumInWorker({
      sourcePath: localPath,
      sourceFormat,
      targetFormat: plan.target,
      packageRoot: getLyceumPackageRoot(`kindle-${sourceHash}`),
      outputPath,
      metadata: options.preserveMetadata === false
        ? {
            title,
            identifier: kindleIdentity,
            asin: kindleIdentity,
          }
        : {
            title,
            author: book.author || undefined,
            // Never default: the book's own language (from its OPF) must win
            // over a guess, or a French book is tagged Portuguese on the Kindle.
            language: book.language || undefined,
            publisher: book.publisher || undefined,
            description: book.description || undefined,
            publishDate: book.publishDate || undefined,
            identifier: book.identifier || kindleIdentity,
            asin: kindleIdentity,
            subject: book.subject || undefined,
            series: book.series || undefined,
            seriesIndex: book.seriesIndex || undefined,
            authorSort: book.authorSort || undefined,
            titleSort: book.titleSort || undefined,
          },
      pdfImageTempDir: sourceFormat === "pdf"
        ? path.join(app.getPath("temp"), "lyceum-pdf-to-epub-images", `kindle-${sourceHash}`)
        : undefined,
      conversionOptions: {
        ...options.conversionOptions,
        // The pages the book marks, if any: whether they are used is decided once its text is known.
        pageNumbers: options.pageNumbers === "off" ? "off" : "auto",
        printPageCount: book.printPageCount || undefined,
        charsPerPage: options.charsPerPage ?? options.conversionOptions?.charsPerPage,
      },
    }, {
      signal,
      onProgress: onProgress
        ? (progress, message) => onProgress(0.05 + Math.min(1, Math.max(0, progress)) * 0.75, "converting", message)
        : undefined,
    });
  } catch (error) {
    await removeKindleTempDir(tempDir);
    return { success: false, error: kindleErrorFromException(error, signal), sourceFormat };
  }

  // The AZW3 exporter writes "<name>.apnx" next to the book when it has pages.
  const pages = device.kind === "kindle" && plan.target === "azw3"
    ? await sensiblePages(outputPath, `${outputPath.replace(/\.[^./\\]+$/, "")}.apnx`, `${outputPath}.estimate.apnx`, book, options)
    : {};

  return {
    success: true,
    filePath: outputPath,
    fileName: outputName,
    converted: true,
    sourceFormat,
    tempDir,
    ...pages,
  };
}

/** Page count stored in an APNX file (u16 right after the content header). */
function readApnxPageCount(apnxPath: string): number | undefined {
  try {
    const data = fs.readFileSync(apnxPath);
    const contentLength = data.readUInt32BE(8);
    return data.readUInt16BE(12 + contentLength + 4);
  } catch {
    return undefined;
  }
}

/**
 * The page numbers a book goes with: the ones it has (`marked`) when they make
 * sense and are wanted, or an estimate written at `estimatePath`.
 */
async function sensiblePages(
  bookPath: string,
  marked: string,
  estimatePath: string,
  book: KindleSendBookInput,
  options: KindleSendOptions,
): Promise<{ apnxPath?: string; pageCount?: number }> {
  if (options.pageNumbers === "off") return {};
  const markedPages = fs.existsSync(marked) ? readApnxPageCount(marked) : undefined;
  fs.mkdirSync(path.dirname(estimatePath), { recursive: true });
  const result = await buildApnxInWorker({
    filePath: bookPath,
    outputPath: estimatePath,
    pageNumbers: options.pageNumbers || "estimate",
    printPageCount: book.printPageCount || undefined,
    markedPages,
    charsPerPage: options.charsPerPage,
  });
  if (result.written && result.apnxPath) return { apnxPath: result.apnxPath, pageCount: result.pageCount };
  if (markedPages) return { apnxPath: marked, pageCount: markedPages };
  if (result.reason && result.reason !== "disabled") console.warn("[kindle] APNX nao gerado:", result.reason);
  return {};
}

/** MOBI/AZW3 files copied as they are; an APNX beside the file is what they are marked with. */
async function buildDirectCopyApnx(
  localPath: string,
  sourceFormat: BookFormat,
  book: KindleSendBookInput,
  options: KindleSendOptions,
): Promise<{ apnxPath?: string; pageCount?: number }> {
  if (options.pageNumbers === "off" || !["azw3", "azw", "mobi", "prc"].includes(sourceFormat)) return {};
  const { fileHash } = await hashFile(localPath);
  return sensiblePages(
    localPath,
    `${localPath.replace(/\.[^./\\]+$/, "")}.apnx`,
    path.join(app.getPath("temp"), "lyceum-kindle-apnx", fileHash, "book.apnx"),
    book,
    options,
  );
}

/**
 * Prepares a book for Amazon's Send to Kindle e-mail service, which accepts
 * EPUB and PDF but rejects AZW3/MOBI/KFX. CBZ is converted to PDF (keeps the
 * page images intact). The library metadata is stamped into a temporary copy so
 * the Kindle shows the edited title/author even if the original file could not
 * be updated.
 */
export async function prepareKindleEmailFile(
  book: KindleSendBookInput,
  options: { preserveMetadata?: boolean; convertPdfToEpub?: boolean; compressImages?: boolean; conversionOptions?: Pick<LyceumConversionOptions, "engine">; maxBytes: number },
  onProgress?: KindleSendProgress,
  signal?: AbortSignal,
): Promise<{ success: boolean; filePath?: string; fileName?: string; converted?: boolean; outputFormat?: string; error?: KindleSendError; tempDir?: string }> {
  const { inferBookFormatFromPath } = await loadLyceumConversionModule();
  const localPath = book.filePath.startsWith("::") ? await copyWindowsMtpBookToTemp(book.filePath) : book.filePath;
  if (!localPath || !fs.existsSync(localPath)) {
    return { success: false, error: { code: "source-missing" } };
  }
  const sourceFormat = inferBookFormatFromPath(localPath) || book.fileType || null;
  if (!sourceFormat) return { success: false, error: { code: "unsupported-format" } };

  const size = (await fs.promises.stat(localPath)).size;
  const plan = planEmailBook(sourceFormat, size, {
    pdfAsEpub: Boolean(options.convertPdfToEpub),
    compressImages: Boolean(options.compressImages),
    maxBytes: options.maxBytes,
  });
  if (plan.action === "unsupported") {
    return { success: false, error: { code: plan.reason, params: { format: sourceFormat.toUpperCase() } } };
  }
  if (plan.action === "send" && plan.tooLarge) {
    return {
      success: false,
      error: {
        code: "too-large",
        params: { size: Math.round((size / 1024 / 1024) * 10) / 10, limit: Math.round((options.maxBytes / 1024 / 1024) * 10) / 10 },
      },
    };
  }

  const { fileHash: sourceHash } = await hashFile(localPath);
  const tempDir = path.join(app.getPath("temp"), "lyceum-kindle-email", `${sourceHash.slice(0, 16)}-${Date.now()}`);
  await fs.promises.mkdir(tempDir, { recursive: true });
  const outputFormat = plan.action === "convert" ? plan.target : sourceFormat;
  const fileName = createKindleOutputName(book, outputFormat);
  const outputPath = path.join(tempDir, fileName);
  const title = path.basename(book.title || book.fileName || localPath, path.extname(book.title || book.fileName || localPath));
  const metadata: EditableBookMetadata = {
    title,
    author: book.author || undefined,
    language: book.language || undefined,
    publisher: book.publisher || undefined,
    description: book.description || undefined,
    publishDate: book.publishDate || undefined,
    identifier: book.identifier || undefined,
    asin: book.asin || undefined,
    subject: book.subject || undefined,
    series: book.series || undefined,
    seriesIndex: book.seriesIndex || undefined,
    authorSort: book.authorSort || undefined,
    titleSort: book.titleSort || undefined,
  };

  try {
    if (plan.action === "convert") {
      onProgress?.(0.05, "converting");
      await convertViaLyceumInWorker({
        sourcePath: localPath,
        sourceFormat,
        targetFormat: plan.target,
        packageRoot: getLyceumPackageRoot(`kindle-email-${sourceHash}`),
        outputPath,
        // The source's own language wins when the library has none.
        metadata: options.preserveMetadata === false ? { title } : metadata,
        pdfImageTempDir: sourceFormat === "pdf"
          ? path.join(app.getPath("temp"), "lyceum-pdf-to-epub-images", `kindle-email-${sourceHash}`)
          : undefined,
        conversionOptions: { ...options.conversionOptions, ...(plan.compress ? EMAIL_COMPRESSED_IMAGES : {}) },
      }, {
        signal,
        onProgress: onProgress
          ? (progress, message) => onProgress(0.05 + Math.min(1, Math.max(0, progress)) * 0.65, "converting", message)
          : undefined,
      });
      return { success: true, filePath: outputPath, fileName, converted: true, outputFormat, tempDir };
    }

    onProgress?.(0.2, "preparing");
    await fs.promises.copyFile(localPath, outputPath);
    if (options.preserveMetadata !== false && (sourceFormat === "epub" || sourceFormat === "pdf")) {
      const stamped = await writeBookMetadataInWorker({
        filePath: outputPath, fileType: sourceFormat, metadata, backupPath: path.join(tempDir, "before-metadata"),
      }).catch(() => null);
      if (stamped && !stamped.fileResult.success) {
        console.warn("[kindle:email] Could not stamp metadata on the copy:", stamped.fileResult.error);
      }
    }
    return { success: true, filePath: outputPath, fileName, converted: false, outputFormat, tempDir };
  } catch (error) {
    await removeKindleTempDir(tempDir);
    return { success: false, error: kindleErrorFromException(error, signal) };
  }
}

export function kindleFailure(book: KindleSendBookInput, error: KindleSendError): KindleSendItemResult {
  return {
    fileHash: book.fileHash,
    title: book.title,
    success: false,
    status: "error",
    error: error.detail || error.code,
    errorCode: error.code,
    errorParams: error.params,
  };
}

export function kindleErrorFromException(error: unknown, signal?: AbortSignal): KindleSendError {
  if (signal?.aborted) return { code: "canceled" };
  if (error instanceof KindleEmailError) return toKindleSendError(error);
  return { code: "conversion-failed", detail: error instanceof Error ? error.message : String(error) };
}

const KINDLE_SEND_TEMP_DIRS = ["lyceum-kindle-send", "lyceum-kindle-email"];

export async function removeKindleTempDir(dir: string | undefined) {
  if (!dir) return;
  const tempRoot = app.getPath("temp");
  if (!KINDLE_SEND_TEMP_DIRS.some((name) => isPathWithin(path.join(tempRoot, name), dir))) return;
  await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => undefined);
}

/** Leftovers of interrupted sends (crash, app closed mid-transfer). */
export async function cleanupStaleKindleTempDirs(maxAgeMs = 24 * 60 * 60 * 1000) {
  for (const name of KINDLE_SEND_TEMP_DIRS) {
    const root = path.join(app.getPath("temp"), name);
    const entries = await fs.promises.readdir(root, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const dir = path.join(root, entry.name);
      const stats = await fs.promises.stat(dir).catch(() => null);
      if (stats && Date.now() - stats.mtimeMs > maxAgeMs) await removeKindleTempDir(dir);
    }
  }
}
