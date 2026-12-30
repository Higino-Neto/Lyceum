import { hasSettablePages } from "../../src/core/page-reader/look";
import fs from "node:fs";
import path from "node:path";
import chokidar, { type FSWatcher } from "chokidar";
import electron from "electron";
import { findPageEngine } from "./page-reader";
import { placeLeftByEpubReader } from "./epub-progress";
import { watchIgnoreFor } from "./watcher-ignores";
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
  getSourceFolders,
  getScanCacheEntry,
  recordScanResult,
  type DocumentRecord,
  type ScanOutcome,
  type WatchFolderRecord,
} from "../local-database";
import {
  LIBRARY_PATH,
  THUMBNAILS_DIR,
} from "./file-service";
import { changesFromFile } from "./metadata-service";
import { catalogType, importableType, titleFromFileName } from "./catalog-formats";
import {
  isPdfMagicBytesValid,
  toStoredMetadata,
  type BookFileType,
} from "./book-file-basics";
import {
  generateThumbnailInWorker as generateThumbnail,
  countPrintedPagesInWorker,
  hashFile,
  inspectBookFile,
} from "../workers/processingClient";

const { app } = electron;

export interface FolderInfo {
  name: string;
  path: string;
  fullPath: string;
  bookCount: number;
  subfolders: FolderInfo[];
  hasChildren?: boolean;
  isLoaded?: boolean;
  stats?: FolderStats;
}

export interface FolderStats {
  bookCount: number;
  totalSizeMB: number;
  lastModified: string | null;
  formatBreakdown: Record<string, number>;
}

export interface FolderChangedPayload {
  event: "add" | "addDir" | "change" | "unlink" | "unlinkDir" | "manual";
  path?: string;
  rootPath?: string;
  changedAt: string;
}

export interface LibraryRootInfo {
  id: number | null;
  type: "library" | "source";
  label: string;
  path: string;
}

interface ProcessFileOptions {
  rootPath?: string;
  isSynced?: boolean;
  generateThumbnail?: boolean;
}

interface LibraryJob {
  key: string;
  run: () => Promise<boolean | void>;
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

export interface NotificationPayload {
  type: "success" | "error" | "warning";
  message: string;
}

let emitLibraryChanged: (() => void) | null = null;
let emitNotification: ((notification: NotificationPayload) => void) | null = null;
let emitFolderChanged: ((payload: FolderChangedPayload) => void) | null = null;
let folderWatcher: FSWatcher | null = null;
let folderWatchDebounce: ReturnType<typeof setTimeout> | null = null;

const FOLDER_STRUCTURE_CACHE_LIMIT = 8;
const folderStructureCache = new Map<string, {
  rootMtime: number;
  value: FolderInfo[];
}>();

export function setLibraryChangeEmitter(callback: (() => void) | null) {
  emitLibraryChanged = callback;
}

export function setNotificationEmitter(callback: ((notification: NotificationPayload) => void) | null) {
  emitNotification = callback;
}

export function setFolderChangeEmitter(callback: ((payload: FolderChangedPayload) => void) | null) {
  emitFolderChanged = callback;
}

let lastNotification: { type: string; message: string } | null = null;

function sendNotification(type: NotificationPayload["type"], message: string) {
  if (lastNotification?.type === type && lastNotification?.message === message) return;
  lastNotification = { type, message };
  emitNotification?.({ type, message });
  if (type === "error") {
    console.error(`[Notification] ${message}`);
  } else {
    console.warn(`[Notification] ${message}`);
  }
}

class LibraryJobQueue {
  private queue: LibraryJob[] = [];
  private queuedKeys = new Set<string>();
  private active = 0;
  private scheduled = false;
  private changedSinceEmit = 0;
  private emitTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly maxConcurrency = 1) {}

  enqueue(job: LibraryJob): boolean {
    if (this.queuedKeys.has(job.key)) return false;
    this.queuedKeys.add(job.key);
    this.queue.push(job);
    this.schedule();
    return true;
  }

  private schedule() {
    if (this.scheduled) return;
    this.scheduled = true;
    setImmediate(() => {
      this.scheduled = false;
      void this.processNext();
    });
  }

  private async processNext() {
    while (this.active < this.maxConcurrency && this.queue.length > 0) {
      const job = this.queue.shift();
      if (!job) return;

      this.active++;
      this.queuedKeys.delete(job.key);

      setImmediate(async () => {
        try {
          const changed = await job.run();
          if (changed !== false) {
            this.changedSinceEmit++;
            if (this.changedSinceEmit >= 6) {
              this.flushChanges();
            }
          }
        } catch (error) {
          console.error("[LibraryService] Background job error:", error);
        } finally {
          this.active--;
          if (this.queue.length > 0) {
            this.schedule();
          } else {
            this.flushChanges();
          }
        }
      });
    }
  }

  private flushChanges() {
    if (this.changedSinceEmit === 0) return;
    if (this.emitTimer) return;
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null;
      if (this.changedSinceEmit === 0) return;
      this.changedSinceEmit = 0;
      emitLibraryChanged?.();
    }, 500);
  }
}

const libraryJobQueue = new LibraryJobQueue(1);

function normalizePathForCompare(filePath: string): string {
  return path.resolve(filePath).replace(/\\/g, "/").toLowerCase();
}

function normalizeCachePath(filePath: string): string {
  return path.resolve(filePath).replace(/\\/g, "/");
}

function safeStat(targetPath: string): fs.Stats | null {
  try {
    return fs.statSync(targetPath);
  } catch {
    return null;
  }
}

function safeReadDir(dirPath: string): fs.Dirent[] {
  try {
    return fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return [];
  }
}

function isVisibleDirectory(item: fs.Dirent): boolean {
  return item.isDirectory() && !item.name.startsWith(".");
}

function getRootMtime(rootPath: string): number {
  return safeStat(rootPath)?.mtimeMs ?? 0;
}

function getCacheKey(rootPath: string, useAbsolutePaths: boolean): string {
  return `${normalizeCachePath(rootPath)}::${useAbsolutePaths ? "abs" : "rel"}`;
}

function setCachedFolderStructure(key: string, rootMtime: number, value: FolderInfo[]) {
  folderStructureCache.delete(key);
  folderStructureCache.set(key, { rootMtime, value });

  while (folderStructureCache.size > FOLDER_STRUCTURE_CACHE_LIMIT) {
    const oldestKey = folderStructureCache.keys().next().value;
    if (!oldestKey) break;
    folderStructureCache.delete(oldestKey);
  }
}

export function invalidateFolderStructureCache(rootPath?: string) {
  if (!rootPath) {
    folderStructureCache.clear();
    return;
  }

  const normalizedRoot = normalizeCachePath(rootPath);
  for (const key of Array.from(folderStructureCache.keys())) {
    if (key.startsWith(`${normalizedRoot}::`)) {
      folderStructureCache.delete(key);
    }
  }
}

export function notifyFolderChanged(payload: Partial<FolderChangedPayload> = {}) {
  invalidateFolderStructureCache(payload.rootPath);
  emitFolderChanged?.({
    event: payload.event ?? "manual",
    path: payload.path,
    rootPath: payload.rootPath,
    changedAt: new Date().toISOString(),
  });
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

function isWithinRoot(rootPath: string, targetPath: string): boolean {
  const relative = path.relative(path.resolve(rootPath), path.resolve(targetPath));
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function categoryForFile(filePath: string, rootPath: string): string | undefined {
  const relativePath = path.relative(rootPath, filePath);
  const pathParts = relativePath.split(path.sep).filter(Boolean);
  return pathParts.length > 1 ? pathParts[0] : undefined;
}

function categoryForFolder(folderPath: string, rootPath: string): string | undefined {
  const relativePath = path.relative(rootPath, folderPath);
  const pathParts = relativePath.split(path.sep).filter(Boolean);
  return pathParts[0];
}

export function getLibraryRoots(): LibraryRootInfo[] {
  const libraryPath = LIBRARY_PATH();
  const sourceFolders = getSourceFolders();
  return [
    {
      id: null,
      type: "library",
      label: "Biblioteca",
      path: libraryPath,
    },
    ...sourceFolders.map((folder) => ({
      id: folder.id,
      type: "source" as const,
      label: folder.label || path.basename(folder.path) || folder.path,
      path: folder.path,
    })),
  ];
}

function sourceRootForPath(filePath: string): WatchFolderRecord | undefined {
  const normalizedFile = normalizePathForCompare(filePath);
  return getSourceFolders().find((folder) => {
    const normalizedRoot = normalizePathForCompare(folder.path);
    return normalizedFile === normalizedRoot || normalizedFile.startsWith(`${normalizedRoot}/`);
  });
}

export function resolveManagedFolderPath(targetFolderPath: string | null | undefined): {
  targetDir: string;
  rootPath: string;
  rootType: "library" | "source";
  category?: string;
} {
  const libraryPath = LIBRARY_PATH();
  const sourceFolders = getSourceFolders();

  if (!targetFolderPath) {
    return {
      targetDir: libraryPath,
      rootPath: libraryPath,
      rootType: "library",
      category: undefined,
    };
  }

  if (path.isAbsolute(targetFolderPath)) {
    const resolvedTarget = path.resolve(targetFolderPath);
    const sourceRoot = sourceFolders.find((folder) => isWithinRoot(folder.path, resolvedTarget));
    if (sourceRoot) {
      return {
        targetDir: resolvedTarget,
        rootPath: path.resolve(sourceRoot.path),
        rootType: "source",
        category: categoryForFolder(resolvedTarget, sourceRoot.path),
      };
    }

    if (isWithinRoot(libraryPath, resolvedTarget)) {
      return {
        targetDir: resolvedTarget,
        rootPath: libraryPath,
        rootType: "library",
        category: categoryForFolder(resolvedTarget, libraryPath),
      };
    }

    throw new Error("Caminho inv\u00e1lido");
  }

  const targetDir = path.resolve(libraryPath, targetFolderPath);
  if (!isWithinRoot(libraryPath, targetDir)) {
    throw new Error("Caminho inv\u00e1lido");
  }

  return {
    targetDir,
    rootPath: libraryPath,
    rootType: "library",
    category: categoryForFolder(targetDir, libraryPath),
  };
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
  let added = 0, removed = 0, updated = 0;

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
  removed = forgetMissingBooks(roots);
  return { added, removed, updated };
}

function listCatalogFiles(directory: string): string[] {
  return safeReadDir(directory).flatMap((item) => {
    const fullPath = path.join(directory, item.name);
    if (isVisibleDirectory(item)) return listCatalogFiles(fullPath);
    return item.isFile() && catalogType(fullPath) ? [fullPath] : [];
  });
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

export function getFolderStructure(rootPath: string = LIBRARY_PATH(), useAbsolutePaths = false): FolderInfo[] {
  if (!fs.existsSync(rootPath)) return [];

  const buildTree = (dirPath: string, relativeTo: string): FolderInfo[] => {
    if (!fs.existsSync(dirPath)) return [];
    const items = safeReadDir(dirPath);
    const folders: FolderInfo[] = [];
    for (const item of items) {
      if (isVisibleDirectory(item)) {
        const itemFullPath = path.join(dirPath, item.name);
        const relativePath = path.relative(relativeTo, itemFullPath);
        const bookFiles = listCatalogFiles(itemFullPath);
        const subfolders = buildTree(itemFullPath, relativeTo);
        folders.push({
          name: item.name,
          path: useAbsolutePaths ? itemFullPath : relativePath,
          fullPath: itemFullPath,
          bookCount: bookFiles.length,
          subfolders,
          hasChildren: subfolders.length > 0,
          isLoaded: true,
        });
      }
    }
    return folders.sort((a, b) => a.name.localeCompare(b.name));
  };

  return buildTree(rootPath, rootPath);
}

export function getFolderStructureCached(
  rootPath: string = LIBRARY_PATH(),
  useAbsolutePaths = false,
): FolderInfo[] {
  if (!fs.existsSync(rootPath)) return [];

  const key = getCacheKey(rootPath, useAbsolutePaths);
  const rootMtime = getRootMtime(rootPath);
  const cached = folderStructureCache.get(key);
  if (cached && cached.rootMtime === rootMtime) {
    folderStructureCache.delete(key);
    folderStructureCache.set(key, cached);
    return cached.value;
  }

  const value = getFolderStructure(rootPath, useAbsolutePaths);
  setCachedFolderStructure(key, rootMtime, value);
  return value;
}

function countDirectBookFiles(folderPath: string): number {
  return safeReadDir(folderPath).filter((item) => item.isFile() && catalogType(path.join(folderPath, item.name))).length;
}

function hasVisibleSubfolders(folderPath: string): boolean {
  return safeReadDir(folderPath).some(isVisibleDirectory);
}

export function getFolderChildren(parentPath: string | null = null): FolderInfo[] {
  const target = resolveManagedFolderPath(parentPath);
  if (!fs.existsSync(target.targetDir)) return [];

  const useAbsolutePaths = target.rootType === "source";
  return safeReadDir(target.targetDir)
    .filter(isVisibleDirectory)
    .map((item) => {
      const itemFullPath = path.join(target.targetDir, item.name);
      return {
        name: item.name,
        path: useAbsolutePaths ? itemFullPath : path.relative(target.rootPath, itemFullPath),
        fullPath: itemFullPath,
        bookCount: countDirectBookFiles(itemFullPath),
        subfolders: [],
        hasChildren: hasVisibleSubfolders(itemFullPath),
        isLoaded: false,
      } satisfies FolderInfo;
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function getFolderStats(folderPath: string | null = null): FolderStats {
  const target = resolveManagedFolderPath(folderPath);
  let bookCount = 0;
  let totalBytes = 0;
  let newestMtime = safeStat(target.targetDir)?.mtimeMs ?? 0;
  const formatBreakdown: Record<string, number> = {};
  const pending = [target.targetDir];

  while (pending.length > 0) {
    const currentDir = pending.pop();
    if (!currentDir) continue;

    for (const item of safeReadDir(currentDir)) {
      const itemPath = path.join(currentDir, item.name);
      const stats = safeStat(itemPath);
      if (!stats) continue;
      newestMtime = Math.max(newestMtime, stats.mtimeMs);

      if (isVisibleDirectory(item)) {
        pending.push(itemPath);
        continue;
      }

      if (!item.isFile() || !catalogType(itemPath)) continue;
      const format = path.extname(item.name).slice(1).toLowerCase() || "unknown";
      bookCount++;
      totalBytes += stats.size;
      formatBreakdown[format] = (formatBreakdown[format] ?? 0) + 1;
    }
  }

  return {
    bookCount,
    totalSizeMB: Number((totalBytes / (1024 * 1024)).toFixed(2)),
    lastModified: newestMtime > 0 ? new Date(newestMtime).toISOString() : null,
    formatBreakdown,
  };
}

export function folderExists(folderPath: string | null = null): boolean {
  try {
    return safeStat(resolveManagedFolderPath(folderPath).targetDir)?.isDirectory() ?? false;
  } catch {
    return false;
  }
}

function findWatchedRootForPath(changedPath?: string): string | undefined {
  if (!changedPath) return undefined;
  return getLibraryRoots()
    .map((root) => root.path)
    .find((rootPath) => isWithinRoot(rootPath, changedPath));
}

function scheduleFolderChanged(event: FolderChangedPayload["event"], changedPath?: string) {
  const rootPath = findWatchedRootForPath(changedPath);
  invalidateFolderStructureCache(rootPath);

  if (folderWatchDebounce) {
    clearTimeout(folderWatchDebounce);
  }

  folderWatchDebounce = setTimeout(() => {
    folderWatchDebounce = null;
    notifyFolderChanged({ event, path: changedPath, rootPath });
  }, 250);
}

let folderWatchStartTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Starts the folder watcher a little after the window appears: walking the
 * library and source folders to set it up competes with the first screen
 * (and with a book opened from the file manager) on slower machines.
 */
export function scheduleLibraryPathWatcher(delayMs: number) {
  if (folderWatcher || folderWatchStartTimer) return;
  folderWatchStartTimer = setTimeout(() => {
    folderWatchStartTimer = null;
    watchLibraryPath();
  }, delayMs);
  folderWatchStartTimer.unref?.();
}

export function stopLibraryPathWatcher() {
  if (folderWatchStartTimer) {
    clearTimeout(folderWatchStartTimer);
    folderWatchStartTimer = null;
  }
  if (folderWatchDebounce) {
    clearTimeout(folderWatchDebounce);
    folderWatchDebounce = null;
  }

  if (folderWatcher) {
    void folderWatcher.close();
    folderWatcher = null;
  }
}

export function watchLibraryPath() {
  stopLibraryPathWatcher();
  if (folderWatchStartTimer) {
    clearTimeout(folderWatchStartTimer);
    folderWatchStartTimer = null;
  }

  const watchedPaths = getLibraryRoots()
    .map((root) => root.path)
    .filter((rootPath) => fs.existsSync(rootPath));

  if (watchedPaths.length === 0) return;

  folderWatcher = chokidar.watch(watchedPaths, {
    persistent: true,
    ignoreInitial: true,
    depth: 99,
    ignorePermissionErrors: true,
    ignored: watchIgnoreFor(watchedPaths),
    awaitWriteFinish: {
      stabilityThreshold: 500,
      pollInterval: 100,
    },
  });

  for (const event of ["add", "addDir", "change", "unlink", "unlinkDir"] as const) {
    folderWatcher.on(event, (changedPath) => {
      scheduleFolderChanged(event, changedPath);
    });
  }

  folderWatcher.on("error", (error) => {
    console.error("[LibraryService] Folder watcher error:", error);
  });
}

export function refreshLibraryPathWatcher() {
  watchLibraryPath();
}

export function getAllFoldersFlat(libraryPath: string): string[] {
  const folders: string[] = [];
  const scan = (dir: string) => {
    if (!fs.existsSync(dir)) return;
    const items = fs.readdirSync(dir, { withFileTypes: true });
    for (const item of items) {
      if (item.isDirectory() && !item.name.startsWith(".")) {
        const fullPath = path.join(dir, item.name);
        const relativePath = path.relative(libraryPath, fullPath);
        folders.push(relativePath);
        scan(fullPath);
      }
    }
  };
  scan(libraryPath);
  return folders.sort((a, b) => a.localeCompare(b));
}

async function getAllBookFilesAsync(dir: string): Promise<string[]> {
  const results: string[] = [];
  let items: fs.Dirent[];
  try {
    items = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch {
    return results;
  }

  await Promise.all(items.map(async (item) => {
    const fullPath = path.join(dir, item.name);
    if (item.isDirectory()) {
      results.push(...await getAllBookFilesAsync(fullPath));
      return;
    }
    if (catalogType(fullPath)) {
      results.push(fullPath);
    }
  }));

  return results;
}

export async function getFolderStructureAsync(
  rootPath: string = LIBRARY_PATH(),
  useAbsolutePaths = false,
): Promise<FolderInfo[]> {
  if (!fs.existsSync(rootPath)) return [];

  const buildTree = async (dirPath: string, relativeTo: string): Promise<FolderInfo[]> => {
    let items: fs.Dirent[];
    try {
      items = await fs.promises.readdir(dirPath, { withFileTypes: true });
    } catch {
      return [];
    }

    const folders: Array<FolderInfo | null> = await Promise.all(items.map(async (item) => {
      if (!item.isDirectory() || item.name.startsWith(".")) return null;

      const itemFullPath = path.join(dirPath, item.name);
      const bookFiles = await getAllBookFilesAsync(itemFullPath);
      const subfolders = await buildTree(itemFullPath, relativeTo);

      return {
        name: item.name,
        path: useAbsolutePaths ? itemFullPath : path.relative(relativeTo, itemFullPath),
        fullPath: itemFullPath,
        bookCount: bookFiles.length,
        subfolders,
        hasChildren: subfolders.length > 0,
        isLoaded: true,
      } satisfies FolderInfo;
    }));

    return folders
      .filter((folder): folder is FolderInfo => Boolean(folder))
      .sort((a, b) => a.name.localeCompare(b.name));
  };

  return buildTree(rootPath, rootPath);
}

export async function getAllFoldersFlatAsync(libraryPath: string): Promise<string[]> {
  const folders: string[] = [];
  const scan = async (dir: string) => {
    let items: fs.Dirent[];
    try {
      items = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    await Promise.all(items.map(async (item) => {
      if (!item.isDirectory() || item.name.startsWith(".")) return;
      const fullPath = path.join(dir, item.name);
      folders.push(path.relative(libraryPath, fullPath));
      await scan(fullPath);
    }));
  };

  await scan(libraryPath);
  return folders.sort((a, b) => a.localeCompare(b));
}

export async function getFolderChildrenAsync(parentPath: string | null = null): Promise<FolderInfo[]> {
  const target = resolveManagedFolderPath(parentPath);
  let items: fs.Dirent[];
  try { items = await fs.promises.readdir(target.targetDir, { withFileTypes: true }); } catch { return []; }
  const useAbsolutePaths = target.rootType === "source";
  const folders = await Promise.all(items.filter(isVisibleDirectory).map(async (item) => {
    const itemFullPath = path.join(target.targetDir, item.name);
    let children: fs.Dirent[] = [];
    try { children = await fs.promises.readdir(itemFullPath, { withFileTypes: true }); } catch { /* inaccessible */ }
    return {
      name: item.name,
      path: useAbsolutePaths ? itemFullPath : path.relative(target.rootPath, itemFullPath),
      fullPath: itemFullPath,
      bookCount: children.filter((child) => child.isFile() && catalogType(path.join(itemFullPath, child.name))).length,
      subfolders: [],
      hasChildren: children.some(isVisibleDirectory),
      isLoaded: false,
    } satisfies FolderInfo;
  }));
  return folders.sort((a, b) => a.name.localeCompare(b.name));
}

export async function getFolderStatsAsync(folderPath: string | null = null): Promise<FolderStats> {
  const target = resolveManagedFolderPath(folderPath);
  let bookCount = 0;
  let totalBytes = 0;
  let newestMtime = 0;
  const formatBreakdown: Record<string, number> = {};
  const pending = [target.targetDir];
  while (pending.length > 0) {
    const currentDir = pending.pop()!;
    let items: fs.Dirent[];
    try { items = await fs.promises.readdir(currentDir, { withFileTypes: true }); } catch { continue; }
    await Promise.all(items.map(async (item) => {
      const itemPath = path.join(currentDir, item.name);
      let stats: fs.Stats;
      try { stats = await fs.promises.stat(itemPath); } catch { return; }
      newestMtime = Math.max(newestMtime, stats.mtimeMs);
      if (isVisibleDirectory(item)) { pending.push(itemPath); return; }
      const format = item.isFile() ? catalogType(itemPath) : null;
      if (!format) return;
      bookCount++;
      totalBytes += stats.size;
      formatBreakdown[format] = (formatBreakdown[format] ?? 0) + 1;
    }));
  }
  return {
    bookCount,
    totalSizeMB: Number((totalBytes / (1024 * 1024)).toFixed(2)),
    lastModified: newestMtime > 0 ? new Date(newestMtime).toISOString() : null,
    formatBreakdown,
  };
}

export function getBooksInFolder(folderPath: string | null): DocumentRecord[] {
  const target = resolveManagedFolderPath(folderPath);
  const allDocs = getAllDocuments();
  if (folderPath === null) {
    return allDocs.filter((doc) => doc.filePath && isWithinRoot(target.rootPath, doc.filePath));
  }
  return allDocs.filter(d => {
    if (!d.filePath) return false;
    const docDir = path.dirname(d.filePath);
    return docDir === target.targetDir || docDir.startsWith(target.targetDir + path.sep);
  });
}
