import { hasSettablePages } from "../../src/core/page-reader/look";
import fs from "node:fs";
import path from "node:path";
import electron from "electron";
import { findPageEngine } from "./page-reader";
import { placeLeftByEpubReader } from "./epub-progress";
import {
  getAllDocuments,
  addDocument,
  getDocumentByHash,
  getDocumentByPath,
  updateThumbnailPath,
  updateDocumentNumPages,
  updateDocumentPath,
  updateDocumentSyncStatus,
  updateDocumentFileIdentity,
  updateFileSize,
  updateMetadata,
  readMetadataFromFile,
  setEmbeddedMetadata,
  updateProcessingStatus,
  updateReadingState,
  deleteDocument,
  getScanCacheEntry,
  recordScanResult,
  type DocumentRecord,
  type ScanOutcome,
} from "../local-database";
import { LIBRARY_PATH, THUMBNAILS_DIR } from "./file-service";
import { changesFromFile } from "./metadata-service";
import { catalogType, importableType, titleFromFileName } from "./catalog-formats";
import { isPdfMagicBytesValid, toStoredMetadata, type BookFileType } from "./book-file-basics";
import {
  generateThumbnailInWorker as generateThumbnail,
  countPrintedPagesInWorker,
  hashFile,
  inspectBookFile,
} from "../workers/processingClient";
import {
  normalizePathForCompare,
  sourceRootForPath,
  isWithinRoot,
  categoryForFile,
  getLibraryRoots,
  getAllBookFilesAsync,
  safeReadDir,
  type LibraryRootInfo,
} from "./library-roots";
import { emitLibraryChanged, sendNotification } from "./library-events";
import { libraryJobQueue } from "./library-jobs";

const { app } = electron;

interface ProcessFileOptions {
  rootPath?: string;
  isSynced?: boolean;
  generateThumbnail?: boolean;
}

export interface ScanLibraryResult {
  queued: number;
  skipped: number;
  total: number;
}

export interface ThumbnailRequest {
  fileHash: string;
  filePath: string;
  fileType?: BookFileType | null;
  force?: boolean;
}

function isCompletedDocumentCurrent(existing: DocumentRecord | undefined, filePath: string): boolean {
  if (!existing || existing.processingStatus !== "completed" || !existing.filePath) return false;
  if (normalizePathForCompare(existing.filePath) !== normalizePathForCompare(filePath)) return false;

  try {
    const stats = fs.statSync(filePath);
    const sameMtime = existing.fileMtime === Math.round(stats.mtimeMs);
    const sameSize = existing.fileSize === stats.size;
    return sameMtime && sameSize;
  } catch {
    return false;
  }
}

/**
 * True when the file was already handled by a previous scan and has not
 * changed since: either indexed (possibly as a duplicate of a book stored at
 * another path, whose document still exists) or known to be unreadable.
 */
function isUnchangedSinceLastScan(filePath: string): boolean {
  const entry = getScanCacheEntry(filePath);
  if (!entry) return false;
  try {
    const stats = fs.statSync(filePath);
    if (entry.fileMtime !== Math.round(stats.mtimeMs) || entry.fileSize !== stats.size) return false;
  } catch {
    return false;
  }
  if (entry.outcome === "failed") return true;
  return Boolean(entry.fileHash && getDocumentByHash(entry.fileHash));
}

function getSupportedThumbnailFileType(filePath: string, fileType?: string | null): BookFileType | null {
  return importableType(filePath) ?? (fileType?.toLowerCase() as BookFileType | undefined) ?? null;
}

type ProcessOutcome = { fileHash: string | null; outcome: ScanOutcome } | undefined;

/**
 * Indexes one book file and remembers the outcome per (path, mtime, size), so
 * the startup scan skips files it already handled: content duplicates of a
 * book stored under another path and unreadable files used to be re-hashed
 * and re-inspected on every launch (hundreds of MB, seconds of CPU).
 */
export async function processFile(filePath: string, options: ProcessFileOptions = {}): Promise<void> {
  let stats: fs.Stats;
  try {
    stats = fs.statSync(filePath);
  } catch {
    return;
  }
  const result = await indexFile(filePath, options);
  if (!result) return;
  try {
    recordScanResult({
      filePath,
      fileMtime: Math.round(stats.mtimeMs),
      fileSize: stats.size,
      fileHash: result.fileHash,
      outcome: result.outcome,
    });
  } catch (error) {
    console.warn("[LibraryService] Could not record scan result:", error);
  }
}

async function indexFile(filePath: string, options: ProcessFileOptions): Promise<ProcessOutcome> {
  try {
    if (!fs.existsSync(filePath)) return undefined;

    const fileType = catalogType(filePath);
    if (!fileType) return undefined;
    const isPdf = fileType === "pdf";
    const thumbnailsDir = THUMBNAILS_DIR();
    const shouldGenerateThumbnail = options.generateThumbnail !== false;
    const existingByPath = getDocumentByPath(filePath);
    const inspection = await inspectBookFile({
      filePath,
      fileType,
      thumbnailsDir,
      includeMetadata: true,
      includeThumbnail: shouldGenerateThumbnail && !existingByPath?.thumbnailPath,
    });
    const { fileHash, numPages = 1, metadata } = inspection;
    const stats = { size: inspection.fileSize };
    const existing = existingByPath || getDocumentByHash(fileHash);
    const sourceRoot = sourceRootForPath(filePath);
    const rootPath = options.rootPath || sourceRoot?.path || LIBRARY_PATH();
    const isSynced = options.isSynced ?? (Boolean(sourceRoot) || isWithinRoot(LIBRARY_PATH(), filePath));
    const category = categoryForFile(filePath, rootPath);

    const replaced = existingByPath !== undefined && existingByPath.fileHash !== fileHash;
    if (replaced && getDocumentByHash(fileHash)) {
      // A book the library already had took the place of another one.
      deleteDocument(existingByPath.fileHash);
      emitLibraryChanged?.();
      return indexFile(filePath, options);
    }
    if (replaced) {
      updateDocumentFileIdentity(existingByPath.fileHash, fileHash, filePath, stats.size);
    }

    if (existing && metadata) {
      const embedded = toStoredMetadata(metadata);
      // Another program changed the file: what it changed comes to the library.
      if (existing.processingStatus === "completed" && existing.fileHash !== fileHash && !existing.metadataPending) {
        updateMetadata(fileHash, changesFromFile(existing, embedded));
      }
      setEmbeddedMetadata(fileHash, embedded);
    }

    if (existing && existing.processingStatus === "completed") {
      if (existing.filePath !== filePath) updateDocumentPath(fileHash, filePath);
      updateDocumentSyncStatus(fileHash, isSynced, category);
      if (shouldGenerateThumbnail && (replaced || !existing.thumbnailPath)) {
        const thumbnailPath = inspection.thumbnailPath || await generateThumbnail(filePath, fileHash, {
          thumbnailsDir, force: false, fileType, logPrefix: "[LibraryService]",
          onWarning: (msg) => sendNotification("warning", msg),
        });
        if (thumbnailPath) {
          updateThumbnailPath(fileHash, thumbnailPath);
        } else if (isPdf && !isPdfMagicBytesValid(filePath)) {
          sendNotification("warning", `PDF appears corrupted: ${path.basename(filePath)}`);
          updateProcessingStatus(fileHash, "failed");
          emitLibraryChanged?.();
        }
      }
      // A book opened as pages already has the size of the printed one.
      if (isPdf || !(existing.numPages > 1)) updateDocumentNumPages(fileHash, numPages);
      updateFileSize(fileHash, stats.size);
      return { fileHash, outcome: "indexed" };
    }

    if (existing && existing.processingStatus === "failed" && isPdf && !isPdfMagicBytesValid(filePath)) {
      emitLibraryChanged?.();
      return { fileHash, outcome: "failed" };
    }

    if (existing) {
      updateProcessingStatus(fileHash, "processing");
    }

    const thumbnailPath = shouldGenerateThumbnail
      ? inspection.thumbnailPath || await generateThumbnail(filePath, fileHash, {
          thumbnailsDir, force: false, fileType, logPrefix: "[LibraryService]",
          onWarning: (msg) => sendNotification("warning", msg),
        })
      : null;

    const pdfCorrupted = isPdf && !thumbnailPath && !isPdfMagicBytesValid(filePath);
    if (pdfCorrupted) {
      sendNotification("warning", `PDF appears corrupted: ${path.basename(filePath)}`);
    }

    if (existing) {
      if (thumbnailPath) updateThumbnailPath(fileHash, thumbnailPath);
      updateFileSize(fileHash, stats.size);
      if (metadata) {
        readMetadataFromFile(fileHash, toStoredMetadata(metadata));
      }
      updateProcessingStatus(fileHash, pdfCorrupted ? "failed" : "completed");
      updateDocumentPath(fileHash, filePath);
      updateDocumentSyncStatus(fileHash, isSynced, category);
      emitLibraryChanged?.();
    } else {
      const title = titleFromFileName(filePath);
      const { returned } = addDocument(title, filePath, fileHash, thumbnailPath || undefined, numPages || 1, fileType);
      const newDoc = getDocumentByHash(fileHash);
      if (newDoc) {
        updateFileSize(fileHash, stats.size);
        // One that came back has what the user gave it.
        if (metadata && !returned) {
          readMetadataFromFile(fileHash, toStoredMetadata(metadata));
          setEmbeddedMetadata(fileHash, toStoredMetadata(metadata));
        }
        updateDocumentSyncStatus(fileHash, isSynced, category);
        updateProcessingStatus(fileHash, pdfCorrupted ? "failed" : "completed");
        emitLibraryChanged?.();
      }
    }
    return { fileHash, outcome: pdfCorrupted ? "failed" : "indexed" };
  } catch (error) {
    console.error("[LibraryService] Error processing file:", error);
    try {
      const { fileHash } = await hashFile(filePath);
      const existing = getDocumentByHash(fileHash);
      if (existing) {
        updateProcessingStatus(fileHash, "failed");
      }
      return { fileHash, outcome: "failed" };
    } catch {
      return { fileHash: null, outcome: "failed" };
    }
  }
}

export async function scanLibrary(): Promise<ScanLibraryResult> {
  const roots = getLibraryRoots();
  let queued = 0;
  let skipped = 0;
  let total = 0;

  for (const root of roots) {
    if (!fs.existsSync(root.path)) continue;

    const bookFiles = await getAllBookFilesAsync(root.path);
    for (const filePath of bookFiles) {
      total++;
      try {
        const existingByPath = getDocumentByPath(filePath);
        if (isCompletedDocumentCurrent(existingByPath, filePath)) {
          skipped++;
          continue;
        }
        if (isUnchangedSinceLastScan(filePath)) {
          skipped++;
          continue;
        }

        const added = libraryJobQueue.enqueue({
          key: `scan:${normalizePathForCompare(filePath)}`,
          run: async () => {
            await processFile(filePath, {
              rootPath: root.path,
              isSynced: true,
              generateThumbnail: false,
            });
            return true;
          },
        });

        if (added) queued++;
      } catch (error) {
        console.error("[LibraryService] Error scanning:", filePath, error);
      }
    }
  }

  // Books deleted while Lyceum was closed, after the moved ones got their new
  // path. Nobody asked for this, so when a whole folder is gone (a disk that is
  // not connected) its books stay until the user syncs.
  libraryJobQueue.enqueue({
    key: "scan:missing",
    run: async () => forgetMissingBooks(
      roots.filter((root) => fs.existsSync(root.path)),
      (filePath) => safeReadDir(path.dirname(filePath)).length === 0,
    ) > 0,
  });

  if (queued === 0 && skipped > 0) {
    emitLibraryChanged?.();
  }

  return { queued, skipped, total };
}

/** Files that gave no cover: the hash is of their bytes, so another try would end the same. */
const coverless = new Set<string>();

export function queueThumbnailGeneration(requests: ThumbnailRequest[]): { queued: number; skipped: number } {
  let queued = 0;
  let skipped = 0;

  for (const request of requests) {
    if (!request.fileHash || !request.filePath) {
      skipped++;
      continue;
    }

    const doc = getDocumentByHash(request.fileHash);
    if (!doc || !doc.filePath || normalizePathForCompare(doc.filePath) !== normalizePathForCompare(request.filePath)) {
      skipped++;
      continue;
    }

    if (!request.force && (coverless.has(request.fileHash) || (doc.thumbnailPath && fs.existsSync(doc.thumbnailPath)))) {
      skipped++;
      continue;
    }

    const fileType = getSupportedThumbnailFileType(request.filePath, request.fileType);
    if (!fileType) {
      skipped++;
      continue;
    }

    const added = libraryJobQueue.enqueue({
      key: `thumb:${request.fileHash}`,
      run: async () => {
        const thumbnailPath = await generateThumbnail(request.filePath, request.fileHash, {
          thumbnailsDir: THUMBNAILS_DIR(),
          force: request.force === true,
          fileType,
          logPrefix: "[LibraryService]",
        });

        if (!thumbnailPath) {
          coverless.add(request.fileHash);
          return false;
        }
        updateThumbnailPath(request.fileHash, thumbnailPath);
        return true;
      },
    });

    if (added) {
      queued++;
    } else {
      skipped++;
    }
  }

  return { queued, skipped };
}

export function queueAllThumbnailRegeneration(): { queued: number; skipped: number; total: number } {
  const docs = getAllDocuments();
  const result = queueThumbnailGeneration(
    docs
      .filter((doc) => Boolean(doc.fileHash && doc.filePath))
      .map((doc) => ({
        fileHash: doc.fileHash,
        filePath: doc.filePath,
        fileType: doc.fileType as BookFileType,
        force: true,
      })),
  );

  return {
    ...result,
    total: docs.length,
  };
}

/** Forgets the books of these folders whose files are gone. */
function forgetMissingBooks(roots: LibraryRootInfo[], keep: (filePath: string) => boolean = () => false): number {
  let removed = 0;
  for (const doc of getAllDocuments()) {
    const { filePath } = doc;
    if (!filePath || doc.isSynced !== 1 || fs.existsSync(filePath) || keep(filePath)) continue;
    if (!roots.some((root) => isWithinRoot(root.path, filePath))) continue;
    if (deleteDocument(doc.fileHash).success) removed++;
  }
  return removed;
}

export async function resyncLibrary(): Promise<{ added: number; removed: number; updated: number }> {
  const roots = getLibraryRoots().filter((root) => fs.existsSync(root.path));
  let added = 0, updated = 0;

  if (roots.length === 0) {
    return { added: 0, removed: 0, updated: 0 };
  }

  const bookFilesByRoot = await Promise.all(roots.map(async (root) => ({
    root,
    files: await getAllBookFilesAsync(root.path),
  })));
  const processInBatches = async (root: LibraryRootInfo, files: string[], batchSize: number) => {
    for (let i = 0; i < files.length; i += batchSize) {
      const batch = files.slice(i, i + batchSize);
      await Promise.all(batch.map(async (filePath) => {
        try {
          const { fileHash } = await hashFile(filePath);
          const existing = getDocumentByHash(fileHash);
          if (!existing) {
            await processFile(filePath, { rootPath: root.path, isSynced: true });
            added++;
          } else if (existing.filePath !== filePath) {
            updateDocumentPath(fileHash, filePath);
            updateDocumentSyncStatus(fileHash, true, categoryForFile(filePath, root.path));
            updated++;
          }
        } catch (error) {
          console.error("[LibraryService] Resync error:", filePath, error);
        }
      }));
    }
  };

  for (const { root, files } of bookFilesByRoot) {
    await processInBatches(root, files, 10);
  }
  // Last: a book that only moved has its new path by now, and keeps its record.
  const removed = forgetMissingBooks(roots);
  return { added, removed, updated };
}

/**
 * Once: EPUBs, and what was converted, were counted in chapter files. Counts the
 * pages of the printed book instead, and moves the progress along, one book at a time.
 */
export function queueBookPageCounts(): void {
  if (!findPageEngine()) return;
  const marker = path.join(app.getPath("userData"), "book-pages-counted");
  if (fs.existsSync(marker)) return;
  const books = getAllDocuments().filter((doc) => hasSettablePages(doc.filePath) && doc.filePath && fs.existsSync(doc.filePath));
  for (const { fileHash } of books) {
    libraryJobQueue.enqueue({
      key: `pages:${fileHash}`,
      run: async () => {
        const doc = getDocumentByHash(fileHash);
        if (!doc) return false;
        const total = await countPrintedPagesInWorker(doc.filePath);
        if (!total || total === doc.numPages) return false;
        const left = placeLeftByEpubReader(doc.annotations)?.percentage;
        updateDocumentNumPages(fileHash, total);
        if (left !== undefined) {
          updateReadingState(fileHash, {
            currentPage: Math.max(1, Math.round(left * total)),
            currentZoom: doc.currentZoom ?? 1,
            currentScroll: doc.currentScroll ?? 0,
            annotations: doc.annotations ?? "[]",
          });
        }
        return true;
      },
    });
  }
  libraryJobQueue.enqueue({ key: "pages:done", run: async () => { fs.writeFileSync(marker, ""); return false; } });
}
