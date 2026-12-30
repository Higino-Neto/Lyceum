import { COVER_FRAME, cropFor, cropPageBox, cropPixels, type CoverCrop } from "../../src/core/library/coverCrop";
import { parentPort, threadId } from "node:worker_threads";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createPdfImageAssetRenderer } from "../../src/lib/lyceum/pdf/imageAssetRenderer";
import type {
  FileConversionWorkerResult,
  HashFileResult,
  InspectBookResult,
  MetadataMutationWorkerResult,
  WorkerRequest,
  WorkerResponse,
  WorkerTaskKind,
  WorkerTaskPayloads,
  WorkerTaskResults,
} from "./protocol";

if (!parentPort) throw new Error("Lyceum processing worker must run inside worker_threads.");
const workerPort = parentPort;

async function hashStream(filePath: string, hash: ReturnType<typeof crypto.createHash>) {
  let fileSize = 0;
  await new Promise<void>((resolve, reject) => {
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk: string | Buffer) => {
      fileSize += Buffer.byteLength(chunk);
      hash.update(chunk);
    });
    stream.on("error", reject);
    stream.on("end", resolve);
  });
  return fileSize;
}

async function hashRegularFile(filePath: string, includeBuffer = false): Promise<HashFileResult> {
  if (includeBuffer) {
    const nodeBuffer = await fs.promises.readFile(filePath);
    const bytes = Uint8Array.from(nodeBuffer);
    return {
      fileHash: crypto.createHash("sha256").update(bytes).digest("hex"),
      fileSize: nodeBuffer.byteLength,
      buffer: bytes.buffer.slice(0),
    };
  }
  const hash = crypto.createHash("sha256");
  const fileSize = await hashStream(filePath, hash);
  return { fileHash: hash.digest("hex"), fileSize };
}

async function hashDirectory(directoryPath: string): Promise<HashFileResult> {
  const hash = crypto.createHash("sha256");
  let fileSize = 0;
  hash.update("lyceum-directory:");
  const visit = async (currentPath: string, relativeRoot = "") => {
    const entries = (await fs.promises.readdir(currentPath, { withFileTypes: true }))
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const entryPath = path.join(currentPath, entry.name);
      const relativePath = path.join(relativeRoot, entry.name).replace(/\\/g, "/");
      hash.update(relativePath);
      if (entry.isDirectory()) await visit(entryPath, relativePath);
      else if (entry.isFile()) fileSize += await hashStream(entryPath, hash);
    }
  };
  await visit(directoryPath);
  return { fileHash: hash.digest("hex"), fileSize };
}

async function hashPath(filePath: string, includeBuffer = false): Promise<HashFileResult> {
  const stats = await fs.promises.stat(filePath);
  return stats.isDirectory() ? hashDirectory(filePath) : hashRegularFile(filePath, includeBuffer);
}

/** Only a file of the same size can be the book: the others are not read, which took minutes in a large folder. */
async function findFileByHash(fileHash: string, searchPaths: string[], fileSize?: number) {
  const pending = [...searchPaths];
  while (pending.length > 0) {
    const candidate = pending.pop()!;
    let stats: fs.Stats;
    try { stats = await fs.promises.stat(candidate); } catch { continue; }
    if (stats.isDirectory()) {
      let entries: fs.Dirent[];
      try { entries = await fs.promises.readdir(candidate, { withFileTypes: true }); } catch { continue; }
      for (const entry of entries) pending.push(path.join(candidate, entry.name));
      continue;
    }
    if (!stats.isFile() || (fileSize && stats.size !== fileSize)) continue;
    if ((await hashRegularFile(candidate)).fileHash === fileHash) return candidate;
  }
  return undefined;
}

async function inspectBook(payload: WorkerTaskPayloads["inspect-book"]): Promise<InspectBookResult> {
  const {
    extractBookMetadata,
    generateThumbnail,
    getBookPageCount,
    validateCbzFile,
  } = await import("../services/document-processing");
  if (payload.fileType === "cbz") await validateCbzFile(payload.filePath);
  const base = await hashPath(payload.filePath, payload.includeBuffer === true);
  const metadataPromise = payload.includeMetadata
    ? extractBookMetadata(payload.filePath, payload.fileType)
    : Promise.resolve(null);
  const pageCountPromise = getBookPageCount(payload.filePath, payload.fileType, "[Worker]");
  const thumbnailPromise = payload.includeThumbnail && payload.thumbnailsDir
    ? generateThumbnail(payload.filePath, base.fileHash, {
        thumbnailsDir: payload.thumbnailsDir,
        force: payload.force === true,
        fileType: payload.fileType,
        logPrefix: "[Worker]",
      })
    : Promise.resolve(null);
  const [metadata, numPages, thumbnailPath] = await Promise.all([metadataPromise, pageCountPromise, thumbnailPromise]);
  return { ...base, metadata: metadata || undefined, numPages, thumbnailPath: thumbnailPath || undefined };
}

type ConversionProgress = (progress: number, message?: string) => void;

async function convertViaLyceum(payload: WorkerTaskPayloads["convert-via-lyceum"], onProgress?: ConversionProgress): Promise<FileConversionWorkerResult> {
  const { convertViaLyceum: convert, flattenConversionStats, usesNextEngine } = await import("../../src/lib/lyceum");
  const { generateThumbnail, getBookPageCount } = await import("../services/document-processing");
  const ownImages = usesNextEngine(payload.sourceFormat, payload.targetFormat, payload.conversionOptions);
  const stagedPdfPath = payload.sourceFormat === "pdf" && payload.pdfImageTempDir && !ownImages
    ? path.join(payload.pdfImageTempDir, "source.pdf")
    : null;
  try {
    if (stagedPdfPath && payload.pdfImageTempDir) {
      await fs.promises.rm(payload.pdfImageTempDir, { recursive: true, force: true });
      await fs.promises.mkdir(payload.pdfImageTempDir, { recursive: true });
      await fs.promises.copyFile(payload.sourcePath, stagedPdfPath);
    }
    const converted = await convert({
      sourcePath: payload.sourcePath,
      sourceFormat: payload.sourceFormat,
      targetFormat: payload.targetFormat,
      packageRoot: payload.packageRoot,
      outputPath: payload.outputPath,
      metadata: payload.metadata,
      renderImageAsset: stagedPdfPath && payload.pdfImageTempDir
        ? createPdfImageAssetRenderer(stagedPdfPath, payload.pdfImageTempDir)
        : undefined,
      conversionOptions: payload.conversionOptions,
      onProgress,
    });
    const hashed = await hashPath(payload.outputPath);
    const thumbnailType = ["pdf", "epub", "azw3", "kfx"].includes(payload.targetFormat)
      ? payload.targetFormat as "pdf" | "epub" | "azw3" | "kfx"
      : undefined;
    const [thumbnailPath, numPages] = await Promise.all([
      thumbnailType && payload.thumbnailsDir
        ? generateThumbnail(payload.outputPath, hashed.fileHash, {
            thumbnailsDir: payload.thumbnailsDir,
            fileType: thumbnailType,
            logPrefix: "[Worker]",
          })
        : Promise.resolve(null),
      getBookPageCount(payload.outputPath, thumbnailType ?? undefined, "[Worker]").then((pages) => pages
        ?? Number(converted.exportReport.stats.pageCount || converted.exportReport.stats.chapterCount || 1)),
    ]);
    return {
      outputPath: payload.outputPath,
      ...hashed,
      packageRoot: converted.packageRoot,
      importReport: converted.importReport,
      exportReport: converted.exportReport,
      thumbnailPath: thumbnailPath || undefined,
      numPages,
      report: flattenConversionStats(converted),
    };
  } finally {
    if (payload.pdfImageTempDir) {
      await fs.promises.rm(payload.pdfImageTempDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

async function convertPdfToEpub(payload: WorkerTaskPayloads["convert-pdf-to-epub"], onProgress?: ConversionProgress): Promise<FileConversionWorkerResult> {
  const { convertPdfToEpub: convert } = await import("../../src/lib/pdf-to-epub");
  const { generateThumbnail, getBookPageCount } = await import("../services/document-processing");
  const stagedPdfPath = path.join(payload.pdfImageTempDir, "source.pdf");
  try {
    await fs.promises.rm(payload.pdfImageTempDir, { recursive: true, force: true });
    await fs.promises.mkdir(payload.pdfImageTempDir, { recursive: true });
    await fs.promises.copyFile(payload.sourcePath, stagedPdfPath);
    const bytes = Uint8Array.from(await fs.promises.readFile(payload.sourcePath));
    const converted = await convert(bytes.buffer, {
      ...payload.metadata,
      renderImageAsset: createPdfImageAssetRenderer(stagedPdfPath, payload.pdfImageTempDir),
      onProgress,
    });
    await fs.promises.writeFile(payload.outputPath, Buffer.from(converted.epub));
    const hashed = await hashPath(payload.outputPath);
    const [thumbnailPath, numPages] = await Promise.all([
      generateThumbnail(payload.outputPath, hashed.fileHash, { thumbnailsDir: payload.thumbnailsDir, fileType: "epub", logPrefix: "[Worker]" }),
      getBookPageCount(payload.outputPath, "epub", "[Worker]"),
    ]);
    return { outputPath: payload.outputPath, ...hashed, thumbnailPath: thumbnailPath || undefined, numPages, report: converted.report };
  } finally {
    await fs.promises.rm(payload.pdfImageTempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function convertEpubToPdf(payload: WorkerTaskPayloads["convert-epub-to-pdf"]): Promise<FileConversionWorkerResult> {
  const { convertEpubToPdf: convert } = await import("../../src/lib/epub-to-pdf");
  const { generateThumbnail } = await import("../services/document-processing");
  const bytes = Uint8Array.from(await fs.promises.readFile(payload.sourcePath));
  const converted = await convert(bytes.buffer, payload.metadata);
  await fs.promises.writeFile(payload.outputPath, Buffer.from(converted.pdf));
  const hashed = await hashPath(payload.outputPath);
  const thumbnailPath = await generateThumbnail(payload.outputPath, hashed.fileHash, {
    thumbnailsDir: payload.thumbnailsDir,
    fileType: "pdf",
    logPrefix: "[Worker]",
  });
  return { outputPath: payload.outputPath, ...hashed, thumbnailPath: thumbnailPath || undefined, numPages: converted.report.pageCount, report: converted.report };
}

/** The chosen part of an image as a JPEG, or the one that fills a page of this shape. */
async function cutCover(imagePath: string, crop: CoverCrop | undefined, frameRatio: number): Promise<Buffer> {
  const { default: sharp } = await import("sharp");
  const upright = await sharp(imagePath).rotate().flatten({ background: "#ffffff" }).toBuffer({ resolveWithObject: true });
  const { width, height } = upright.info;
  const area = cropPixels(crop ?? cropFor(width / height, frameRatio), width, height);
  return sharp(upright.data).extract(area).resize(1800, 2400, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer();
}

async function applyPdfCover(payload: WorkerTaskPayloads["apply-book-cover"]): Promise<MetadataMutationWorkerResult> {
  const [{ PDFDocument }, { generateThumbnail }] = await Promise.all([
    import("pdf-lib"),
    import("../services/document-processing"),
  ]);
  const pdfDoc = await PDFDocument.load(await fs.promises.readFile(payload.filePath));
  const { width, height } = pdfDoc.getPage(0).getSize();
  if (payload.mode === "crop") {
    // The page stays as it is, text and all: only the part that shows changes.
    const page = pdfDoc.getPage(0);
    const box = cropPageBox(page.getCropBox(), page.getRotation().angle, payload.crop ?? { x: 0, y: 0, width: 1, height: 1 });
    page.setCropBox(box.x, box.y, box.width, box.height);
  } else {
    const image = await pdfDoc.embedJpg(await cutCover(payload.imagePath, payload.crop, width / height));
    if (payload.mode === "replace") pdfDoc.removePage(0);
    const newPage = pdfDoc.insertPage(0, [width, height]);
    newPage.drawImage(image, { x: 0, y: 0, width, height });
  }
  const tempPath = `${payload.filePath}.lyceum-tmp`;
  await fs.promises.writeFile(tempPath, Buffer.from(await pdfDoc.save()));
  await fs.promises.rename(tempPath, payload.filePath);
  const hashed = await hashPath(payload.filePath);
  const thumbnailPath = await generateThumbnail(payload.filePath, hashed.fileHash, {
    thumbnailsDir: payload.thumbnailsDir,
    force: true,
    fileType: "pdf",
    logPrefix: "[Worker]",
  });
  return { fileResult: { success: true, warnings: [] }, ...hashed, thumbnailPath: thumbnailPath || undefined, numPages: pdfDoc.getPageCount() };
}

async function applyBookCover(payload: WorkerTaskPayloads["apply-book-cover"]): Promise<MetadataMutationWorkerResult> {
  const fileType = (payload.fileType || path.extname(payload.filePath).slice(1)).toLowerCase();
  if (fileType === "pdf" && payload.mode !== "library") return applyPdfCover(payload);
  const { readBookMetadataFromFile, setBookCoverInFile, writeThumbnailFile } = await import("../../src/lib/lyceum/metadata/fileMetadata");
  let { imagePath } = payload;
  let folder: string | undefined;
  if (payload.crop) {
    folder = await fs.promises.mkdtemp(path.join(os.tmpdir(), "lyceum-cover-"));
    imagePath = path.join(folder, "cover.jpg");
    await fs.promises.writeFile(imagePath, await cutCover(payload.imagePath, payload.crop, COVER_FRAME));
  }
  if (payload.mode === "library") {
    const { fileHash } = await hashPath(payload.filePath);
    const thumbnailPath = path.join(payload.thumbnailsDir, `${fileHash}-thumb.webp`);
    await writeThumbnailFile(imagePath, thumbnailPath);
    if (folder) await fs.promises.rm(folder, { recursive: true, force: true }).catch(() => undefined);
    return { fileResult: { success: false, warnings: [] }, thumbnailPath };
  }
  // What the library does not know stays as the file has it.
  const given = Object.fromEntries(Object.entries(payload.metadata).filter(([, value]) => value !== undefined));
  const metadata = { ...await readBookMetadataFromFile(payload.filePath, fileType), ...given };
  const fileResult = await setBookCoverInFile(payload.filePath, fileType, imagePath, metadata);
  const hashed = fileResult.success ? await hashPath(payload.filePath) : undefined;
  const thumbnailHash = hashed?.fileHash || payload.currentFileHash || crypto.createHash("sha256").update(payload.filePath).digest("hex");
  const thumbnailPath = path.join(payload.thumbnailsDir, `${thumbnailHash}-thumb.webp`);
  await writeThumbnailFile(imagePath, thumbnailPath);
  if (folder) await fs.promises.rm(folder, { recursive: true, force: true }).catch(() => undefined);
  return { fileResult, ...(hashed || {}), thumbnailPath };
}

async function runPdfTool(request: WorkerTaskPayloads["pdf-tool"], onProgress?: ConversionProgress): Promise<WorkerTaskResults["pdf-tool"]> {
  const tools = await import("../services/pdf-tools");
  switch (request.operation) {
    case "build-pdf": return { operation: "result", result: await tools.buildPdf(request.input, onProgress) };
    case "images-to-cbz": return { operation: "result", result: await tools.imagesToCbz(request.input, onProgress) };
    case "mark-pdf": {
      const { markPdf } = await import("../services/pdf-marks");
      return { operation: "result", result: await markPdf(request.input, onProgress) };
    }
    case "impose-pdf": {
      const { imposePdf } = await import("../services/pdf-print");
      return { operation: "result", result: await imposePdf(request.input, onProgress) };
    }
    case "info": return { operation: "info", info: await tools.getPdfToolInfo(request.input.filePath) };
    case "thumbnails": return {
      operation: "thumbnails",
      thumbnails: await tools.renderPdfThumbnails(request.input.filePath, request.input.pages, request.input.maxDimension),
    };
    case "analyze-exercises": {
      const { analyzePdfExercises } = await import("../services/pdf-exercise-extractor");
      return { operation: "exercises", analysis: await analyzePdfExercises(request.input.filePath, onProgress) };
    }
    default: throw new Error("Operacao de PDF desconhecida");
  }
}

async function execute<K extends WorkerTaskKind>(kind: K, payload: WorkerTaskPayloads[K], onProgress?: ConversionProgress): Promise<WorkerTaskResults[K]> {
  switch (kind) {
    case "ping": return { pong: true, pid: process.pid } as WorkerTaskResults[K];
    case "hash-file": {
      const input = payload as WorkerTaskPayloads["hash-file"];
      return await hashPath(input.filePath, input.includeBuffer) as WorkerTaskResults[K];
    }
    case "find-file-by-hash": {
      const input = payload as WorkerTaskPayloads["find-file-by-hash"];
      return { filePath: await findFileByHash(input.fileHash, input.searchPaths, input.fileSize) } as WorkerTaskResults[K];
    }
    case "count-pages": {
      const { countPrintedPages } = await import("../services/document-processing");
      return { pages: await countPrintedPages((payload as WorkerTaskPayloads["count-pages"]).filePath) } as WorkerTaskResults[K];
    }
    case "find-isbn": {
      const input = payload as WorkerTaskPayloads["find-isbn"];
      const { findIsbnInBook } = await import("../services/isbn-finder");
      return { isbn: await findIsbnInBook(input.filePath, input.fileType) } as WorkerTaskResults[K];
    }
    case "own-cover": {
      const input = payload as WorkerTaskPayloads["own-cover"];
      const { writeOwnCover } = await import("../services/document-processing");
      return { written: await writeOwnCover(input.filePath, input.fileType, input.outputPath) } as WorkerTaskResults[K];
    }
    case "inspect-book": return await inspectBook(payload as WorkerTaskPayloads["inspect-book"]) as WorkerTaskResults[K];
    case "generate-thumbnail": {
      const input = payload as WorkerTaskPayloads["generate-thumbnail"];
      const { generateThumbnail } = await import("../services/document-processing");
      const thumbnailPath = await generateThumbnail(input.filePath, input.fileHash, {
        thumbnailsDir: input.thumbnailsDir, fileType: input.fileType, force: input.force, firstPage: input.firstPage, logPrefix: "[Worker]",
      });
      return { thumbnailPath: thumbnailPath || undefined } as WorkerTaskResults[K];
    }
    case "convert-via-lyceum": return await convertViaLyceum(payload as WorkerTaskPayloads["convert-via-lyceum"], onProgress) as WorkerTaskResults[K];
    case "convert-pdf-to-epub": return await convertPdfToEpub(payload as WorkerTaskPayloads["convert-pdf-to-epub"], onProgress) as WorkerTaskResults[K];
    case "convert-epub-to-pdf": return await convertEpubToPdf(payload as WorkerTaskPayloads["convert-epub-to-pdf"]) as WorkerTaskResults[K];
    case "extract-vocabulary": {
      const input = payload as WorkerTaskPayloads["extract-vocabulary"];
      const { extractVocabularyFromEpub } = await import("../services/vocabulary-service");
      return { words: extractVocabularyFromEpub(input.filePath) } as WorkerTaskResults[K];
    }
    case "write-book-metadata": {
      const input = payload as WorkerTaskPayloads["write-book-metadata"];
      const { writeBookMetadataSafely } = await import("../../src/lib/lyceum/metadata/safeWrite");
      const { embedded, ...fileResult } = await writeBookMetadataSafely(input.filePath, input.fileType, input.metadata, input.backupPath);
      const hashed = fileResult.success ? await hashPath(input.filePath) : undefined;
      return { fileResult, embedded, ...(hashed || {}) } as WorkerTaskResults[K];
    }
    case "apply-book-cover": return await applyBookCover(payload as WorkerTaskPayloads["apply-book-cover"]) as WorkerTaskResults[K];
    case "prepare-cover-image": {
      const input = payload as WorkerTaskPayloads["prepare-cover-image"];
      const { writeCoverImageFile } = await import("../../src/lib/lyceum/metadata/fileMetadata");
      await writeCoverImageFile(input.sourcePath, input.outputPath);
      return { outputPath: input.outputPath } as WorkerTaskResults[K];
    }
    case "inspect-kindle-book": {
      const input = payload as WorkerTaskPayloads["inspect-kindle-book"];
      const { inspectKindleBook } = await import("../services/kindle-book-inspector");
      return await inspectKindleBook(input) as WorkerTaskResults[K];
    }
    case "build-apnx": {
      const input = payload as WorkerTaskPayloads["build-apnx"];
      const { writeApnxForMobiFile } = await import("../../src/lib/lyceum");
      return writeApnxForMobiFile(input.filePath, input) as WorkerTaskResults[K];
    }
    case "estimate-converted-size": {
      const input = payload as WorkerTaskPayloads["estimate-converted-size"];
      const { estimateConvertedSize } = await import("../../src/lib/lyceum/images/estimateOutputSize");
      const bytes = await estimateConvertedSize(input.filePath, input.sourceFormat, input.conversionOptions);
      return { bytes } as WorkerTaskResults[K];
    }
    case "validate-azw3": {
      const input = payload as WorkerTaskPayloads["validate-azw3"];
      const { validateAzw3File } = await import("../../src/lib/lyceum");
      return validateAzw3File(input.filePath) as unknown as WorkerTaskResults[K];
    }
    case "output-preview-export": {
      const input = payload as WorkerTaskPayloads["output-preview-export"];
      const { exportOutputPreview } = await import("../services/output-preview-export");
      return await exportOutputPreview({
        ...input,
        renderImageAsset: input.sourceFormat === "pdf"
          ? createPdfImageAssetRenderer(input.sourcePath, path.join(input.outputDir, "pdf-images"))
          : undefined,
      }) as WorkerTaskResults[K];
    }
    case "prepare-learning-document": {
      const input = payload as WorkerTaskPayloads["prepare-learning-document"];
      const { prepareLearningDocument } = await import("../../src/lib/lyceum/linguistic/prepare");
      return await prepareLearningDocument({ ...input, onProgress }) as WorkerTaskResults[K];
    }
    case "prepare-docx-print": {
      const input = payload as WorkerTaskPayloads["prepare-docx-print"];
      const { prepareDocxPrintFile } = await import("../../src/lib/lyceum/importers/docxImporter");
      return await prepareDocxPrintFile(input.sourcePath, input.htmlPath, onProgress) as WorkerTaskResults[K];
    }
    case "pdf-tool": return await runPdfTool(payload as WorkerTaskPayloads["pdf-tool"], onProgress) as WorkerTaskResults[K];
    default: throw new Error(`Unknown worker task: ${String(kind)}`);
  }
}

workerPort.on("message", async (request: WorkerRequest) => {
  try {
    workerPort.postMessage({ type: "progress", requestId: request.requestId, progress: 0, message: `Starting ${request.kind}` } satisfies WorkerResponse);
    const value = await execute(request.kind, request.payload as never, (progress, message) => {
      workerPort.postMessage({ type: "progress", requestId: request.requestId, progress, message } satisfies WorkerResponse);
    });
    workerPort.postMessage({ type: "progress", requestId: request.requestId, progress: 1, message: `Finished ${request.kind}` } satisfies WorkerResponse);
    const response: WorkerResponse = { type: "result", requestId: request.requestId, success: true, value };
    const transfer = value && typeof value === "object" && "buffer" in value && value.buffer instanceof ArrayBuffer ? [value.buffer] : [];
    workerPort.postMessage(response, transfer);
  } catch (error) {
    const response: WorkerResponse = {
      type: "result",
      requestId: request.requestId,
      success: false,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    };
    workerPort.postMessage(response);
  }
});

workerPort.postMessage({ type: "ready", workerId: threadId } satisfies WorkerResponse);
