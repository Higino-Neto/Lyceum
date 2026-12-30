import Database from "better-sqlite3";
import electron from "electron";
import path from "path";
import { backupDatabase, LibraryUpdateError } from "./infrastructure/database-backup";
import type { BookCategory, CategoryRepository } from "../src/core/library/category";
import type {
  DocumentMetadataPatch,
  DocumentMetadataRepository,
} from "../src/core/library/document-metadata";
import type { DocumentFileRepository } from "../src/core/library/document-files";
import { assertReadingStatus, type ReaderProgressRepository, type ReadingPosition } from "../src/core/reader/progress";
import {
  CURRENT_SQLITE_SCHEMA_VERSION,
  getSqliteSchemaVersion,
  needsMigration,
  NewerSchemaError,
  runDatabaseMigrations,
} from "./database-migrations";
import {
  ensureApplicationSchema,
  ensureBootstrapSchema,
  ensurePostMigrationSchema,
} from "./infrastructure/sqlite-schema";
import {
  createSqliteDocumentQueryRepository,
  type DocumentQueryRepository,
} from "./infrastructure/sqlite-document-query";
import {
  createSqliteDocumentSearchIndex,
  type DocumentSearchIndex,
} from "./infrastructure/sqlite-document-search-index";
import { createSqliteDocumentMetadataRepository } from "./infrastructure/sqlite-document-metadata-repository";
import { createSqliteLibraryBookRepository, type LibraryBookRepository } from "./infrastructure/sqlite-library-book-repository";
import { createSqliteDocumentFileRepository } from "./infrastructure/sqlite-document-file-repository";
import { createSqliteReaderProgressRepository } from "./infrastructure/sqlite-reader-progress-repository";
import { getFileMtime, getFileName, getFolderPath } from "./infrastructure/document-file-metadata";
import { createSqliteCategoryRepository } from "./infrastructure/sqlite-category-repository";
import {
  createSqliteWordIndexRepository,
  type WordIndexEntry,
  type WordIndexRepository,
} from "./infrastructure/sqlite-word-index-repository";
import {
  createSqliteWatchFolderRepository,
  type WatchFolderRecord,
  type WatchFolderRepository,
} from "./infrastructure/sqlite-watch-folder-repository";
import type {
  BookFileType,
  DocumentRecord,
  LibraryFileTypeFilter,
  LibraryListQuery,
  LibraryListResult,
  LibrarySection,
  LibrarySortOption,
  ReadingStatus,
} from "../src/types/LibraryTypes";

const { app } = electron;

export type {
  BookFileType,
  DocumentRecord,
  LibraryFileTypeFilter,
  LibraryListQuery,
  LibraryListResult,
  LibrarySection,
  LibrarySortOption,
};

export type { BookCategory } from "../src/core/library/category";

export interface DocumentWithCategories extends DocumentRecord {
  categories: BookCategory[];
}

let db: Database.Database;
let documentQueries: DocumentQueryRepository;
let documentSearchIndex: DocumentSearchIndex;
let libraryBooks: LibraryBookRepository;
let documentMetadata: DocumentMetadataRepository;
let documentFiles: DocumentFileRepository;
let readerProgress: ReaderProgressRepository;
let categories: CategoryRepository;
let wordIndex: WordIndexRepository;
let watchFolders: WatchFolderRepository;

function normalizeStoredPath(filePath: string | null | undefined): string | null {
  return filePath ? filePath.replace(/\\/g, "/") : null;
}

function hydrateDocumentFileMetadata(): void {
  try {
    const docs = db.prepare<[], Pick<DocumentRecord, "id" | "filePath" | "fileName" | "folderPath" | "fileMtime" | "importedAt" | "updatedAt">>(
      `SELECT id, filePath, fileName, folderPath, fileMtime, importedAt, updatedAt FROM documents WHERE filePath IS NOT NULL`
    ).all();

    const update = db.prepare(
      `UPDATE documents
       SET fileName = ?,
           folderPath = ?,
           fileMtime = COALESCE(?, fileMtime),
           importedAt = COALESCE(importedAt, createdAt),
           updatedAt = COALESCE(updatedAt, createdAt)
       WHERE id = ?`
    );

    const updateMany = db.transaction((items: typeof docs) => {
      for (const doc of items) {
        const nextFileName = doc.fileName || getFileName(doc.filePath);
        const nextFolderPath = getFolderPath(doc.filePath);
        const nextMtime = doc.fileMtime ?? getFileMtime(doc.filePath);
        // Rewriting every row on every launch costs WAL writes for nothing.
        if (
          doc.fileName === nextFileName &&
          doc.folderPath === nextFolderPath &&
          (nextMtime === null || nextMtime === undefined || doc.fileMtime === nextMtime) &&
          doc.importedAt &&
          doc.updatedAt
        ) {
          continue;
        }

        update.run(nextFileName, nextFolderPath, nextMtime, doc.id);
      }
    });

    updateMany(docs);
  } catch (error) {
    console.error("[DB] Error hydrating document file metadata:", error);
  }
}

export function initDatabase() {
  const startedAt = Date.now();
  const dbPath = path.join(app.getPath("userData"), "app.db");
  db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  db.pragma("temp_store = MEMORY");
  documentQueries = createSqliteDocumentQueryRepository(
    db,
    path.join(app.getPath("userData"), "library"),
  );

  const backupFolder = path.join(app.getPath("userData"), "backups");
  const migrating = needsMigration(db);
  if (migrating) {
    try {
      console.info("[DB] Backup before the migration:", backupDatabase(db, backupFolder));
    } catch (error) {
      console.error("[DB] No backup, so the library was not migrated:", error);
      db.close();
      throw new LibraryUpdateError(error, backupFolder);
    }
  }
  const failure = (error: unknown) => (migrating && !(error instanceof NewerSchemaError) ? new LibraryUpdateError(error, backupFolder) : error);

  ensureBootstrapSchema(db);

  try {
    runDatabaseMigrations(db, 1, ({ version, name }) => {
      console.info(`[DB] Applied SQLite migration ${version}: ${name}`);
    });
  } catch (error) {
    console.error("[DB] Core SQLite migration failed:", {
      dbPath,
      schemaVersion: getSqliteSchemaVersion(db),
      error,
    });
    db.close();
    throw failure(error);
  }

  ensureApplicationSchema(db);


  try {
    runDatabaseMigrations(db, CURRENT_SQLITE_SCHEMA_VERSION, ({ version, name }) => {
      console.info(`[DB] Applied SQLite migration ${version}: ${name}`);
    });
  } catch (error) {
    console.error("[DB] SQLite migration failed:", {
      dbPath,
      schemaVersion: getSqliteSchemaVersion(db),
      error,
    });
    db.close();
    throw failure(error);
  }

  ensurePostMigrationSchema(db);
  categories = createSqliteCategoryRepository(
    db,
    path.join(app.getPath("userData"), "library"),
  );
  wordIndex = createSqliteWordIndexRepository(db);
  watchFolders = createSqliteWatchFolderRepository(db);

  const updateStmt = db.prepare(`
    UPDATE documents
    SET thumbnailPath = REPLACE(thumbnailPath, '.jpg', '-1.jpg')
    WHERE thumbnailPath IS NOT NULL AND thumbnailPath NOT LIKE '%-1.jpg'
  `);
  updateStmt.run();

  // Only touch rows whose type is actually wrong (this used to rewrite the
  // whole table on every launch).
  db.exec(`
    UPDATE documents SET fileType = 'epub'
    WHERE LOWER(filePath) LIKE '%.epub' AND fileType IS NOT 'epub';
    UPDATE documents SET fileType = 'pdf'
    WHERE LOWER(filePath) LIKE '%.pdf' AND fileType IS NOT 'pdf';
  `);

  db.exec(`DELETE FROM documents WHERE fileType = 'pdf' AND LOWER(filePath) LIKE '%.docx'`);
  db.exec(`DELETE FROM documents WHERE fileType = 'pdf' AND LOWER(filePath) LIKE '%.txt'`);
  db.exec(`DELETE FROM documents WHERE fileType = 'pdf' AND LOWER(filePath) LIKE '%.html'`);
  db.exec(`DELETE FROM documents WHERE fileType = 'pdf' AND LOWER(filePath) LIKE '%.htm'`);

  hydrateDocumentFileMetadata();

  documentSearchIndex = createSqliteDocumentSearchIndex(db);
  documentSearchIndex.rebuildIfStale();
  libraryBooks = createSqliteLibraryBookRepository(db, documentSearchIndex);
  libraryBooks.repair();
  documentMetadata = createSqliteDocumentMetadataRepository(db, libraryBooks);
  documentFiles = createSqliteDocumentFileRepository(db, documentSearchIndex, libraryBooks);
  readerProgress = createSqliteReaderProgressRepository(db);
  console.info("[DB] SQLite ready", {
    dbPath,
    schemaVersion: getSqliteSchemaVersion(db),
    expectedSchemaVersion: CURRENT_SQLITE_SCHEMA_VERSION,
    durationMs: Date.now() - startedAt,
  });
  return db;
}

export function getCategoryRepository(): CategoryRepository {
  return categories;
}

/** Joins, separates and changes books. */
export function getLibraryBooks(): LibraryBookRepository {
  return libraryBooks;
}

export function getDocumentMetadataRepository(): DocumentMetadataRepository {
  return documentMetadata;
}

export function createCategory(name: string, color?: string): BookCategory | null {
  return categories.create(name, color);
}

export function updateCategory(id: number, name: string, color: string): boolean {
  return categories.update(id, name, color);
}

export function deleteCategory(id: number): boolean {
  return categories.remove(id);
}

export function getAllCategories(): BookCategory[] {
  return categories.list();
}

export function getCategoryById(id: number): BookCategory | null {
  return categories.find(id);
}

export function getCategoriesForDocument(documentId: number): BookCategory[] {
  return categories.listForDocument(documentId);
}

export function getCategoriesForDocumentByHash(fileHash: string): BookCategory[] {
  return categories.listForDocumentHash(fileHash);
}

export function setDocumentCategories(documentId: number, categoryIds: number[]): boolean {
  return categories.setForDocument(documentId, categoryIds);
}

export function addCategoryToDocument(documentId: number, categoryId: number): boolean {
  return categories.addToDocument(documentId, categoryId);
}

export function removeCategoryFromDocument(documentId: number, categoryId: number): boolean {
  return categories.removeFromDocument(documentId, categoryId);
}

export function getDocumentsByCategory(categoryId: number): DocumentRecord[] {
  return db.prepare<[number], DocumentRecord>(
    `SELECT d.* FROM documents d
     INNER JOIN document_categories dc ON d.id = dc.documentId
     WHERE dc.categoryId = ?
     ORDER BY d.title`
  ).all(categoryId);
}

export function getCategoryColors(): string[] {
  return categories.listColors();
}

export function importCategoriesFromFolders(): number {
  return categories.importFromFolders();
}

export function updateLastOpened(fileHash: string) {
  readerProgress.markOpened(fileHash);
}

export function updateReadingState(fileHash: string, state: ReadingPosition) {
  readerProgress.savePosition(fileHash, state);
  libraryBooks.noticeStatus(fileHash);
}

export function updateReadingStatus(fileHash: string, status: ReadingStatus): boolean {
  assertReadingStatus(status);
  return libraryBooks.setStatus(fileHash, status);
}

/** `returned`: the file had been here, and came back with what it had. */
export function addDocument(
  title: string,
  filePath: string,
  fileHash: string,
  thumbnailPath: string | undefined,
  numPages: number = 1,
  fileType: BookFileType = "pdf",
  isSynced: number = 0,
): { id: number; returned: boolean } {
  const place = { filePath, fileName: getFileName(filePath), folderPath: getFolderPath(filePath), fileMtime: getFileMtime(filePath), isSynced };
  const returned = libraryBooks.comeBack(fileHash, place);
  if (returned !== undefined) return { id: returned, returned: true };
  const statement = db.prepare(`
        INSERT INTO documents (title, filePath, fileHash, fileName, folderPath, fileMtime, thumbnailPath, numPages, fileType, isSynced)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
  const result = statement.run(
    title,
    filePath,
    fileHash,
    getFileName(filePath),
    getFolderPath(filePath),
    getFileMtime(filePath),
    thumbnailPath || null,
    numPages,
    fileType,
    isSynced,
  );
  const id = Number(result.lastInsertRowid);
  libraryBooks.adopt(id);
  documentSearchIndex.refreshById(id);
  return { id, returned: false };
}
export function getAllDocuments(): DocumentRecord[] {
  return documentQueries.all();
}

export function getDocumentFolderCounts(): Record<string, number> {
  return documentQueries.folderCounts();
}

export function getLibraryOverview(folderPath: string | null, includeSubfolders: boolean) {
  return documentQueries.overview(folderPath, includeSubfolders);
}

export function listDocuments(query: LibraryListQuery = {}): LibraryListResult {
  return documentQueries.list(query);
}
export function getDocumentByHash(
  fileHash: string,
): DocumentRecord | undefined {
  return documentQueries.byHash(fileHash);
}

export function getDocumentByFilePath(
  filePath: string,
): DocumentRecord | undefined {
  return documentQueries.byFilePath(filePath);
}

export function getLastDocument(): DocumentRecord | undefined {
  return documentQueries.lastOpened();
}

export function getDocumentsOfBook(libraryBookId: string): DocumentRecord[] {
  return documentQueries.byLibraryBook(libraryBookId);
}

export function getDocumentsByLog(logId: string): DocumentRecord[] {
  return documentQueries.byLog(logId);
}

export function getDocumentByTitle(title: string): DocumentRecord | undefined {
  return documentQueries.byTitle(title);
}

export type ScanOutcome = "indexed" | "failed";

export interface ScanCacheEntry {
  filePath: string;
  fileMtime: number;
  fileSize: number;
  fileHash: string | null;
  outcome: ScanOutcome;
}

export function getScanCacheEntry(filePath: string): ScanCacheEntry | undefined {
  return db
    .prepare("SELECT filePath, fileMtime, fileSize, fileHash, outcome FROM library_scan_cache WHERE filePath = ?")
    .get(filePath) as ScanCacheEntry | undefined;
}

export function recordScanResult(entry: ScanCacheEntry) {
  db.prepare(
    `INSERT INTO library_scan_cache (filePath, fileMtime, fileSize, fileHash, outcome, updatedAt)
     VALUES (@filePath, @fileMtime, @fileSize, @fileHash, @outcome, CURRENT_TIMESTAMP)
     ON CONFLICT(filePath) DO UPDATE SET fileMtime = excluded.fileMtime, fileSize = excluded.fileSize,
       fileHash = excluded.fileHash, outcome = excluded.outcome, updatedAt = excluded.updatedAt`,
  ).run(entry);
}

export function getDocumentByPath(filePath: string): DocumentRecord | undefined {
  return documentQueries.byFilePath(filePath);
}

export function updateDocumentPath(fileHash: string, newPath: string) {
  documentFiles.updatePath(fileHash, newPath);
}

export function updateDocumentFileType(
  fileHash: string,
  fileType: BookFileType
) {
  documentFiles.updateFileType(fileHash, fileType);
}

export function updateDocumentNumPages(fileHash: string, numPages: number) {
  documentFiles.updateNumPages(fileHash, numPages);
}

export function updateDocumentSyncStatus(fileHash: string, isSynced: boolean, category?: string) {
  documentFiles.updateSyncStatus(fileHash, isSynced, category);
}

/**
 * Everything a cover thumbnail can be reached by: recorded paths, plus the
 * hash of every known file (thumb:// resolves covers by hash prefix).
 */
export function listReferencedThumbnailPaths(): string[] {
  const rows = db.prepare("SELECT thumbnailPath, fileHash FROM documents").all() as Array<{ thumbnailPath: string | null; fileHash: string | null }>;
  const references: string[] = [];
  for (const row of rows) {
    if (row.thumbnailPath) references.push(row.thumbnailPath);
    if (row.fileHash) references.push(`${row.fileHash}-*`);
  }
  return [...references, ...libraryBooks.storedCovers()];
}

let coverListener: ((thumbnailPath: string) => void) | null = null;
/** Told of every cover that is drawn: a new one can have the path of the old. */
export function setCoverListener(listener: typeof coverListener) {
  coverListener = listener;
}

export function updateThumbnailPath(fileHash: string, thumbnailPath: string) {
  documentFiles.updateThumbnailPath(fileHash, thumbnailPath);
  coverListener?.(thumbnailPath);
}

export function getDocumentsBySyncStatus(synced: boolean): DocumentRecord[] {
  return documentQueries.bySyncStatus(synced);
}

export function getCategories(): string[] {
  return documentQueries.legacyCategories();
}

export function searchDocuments(query: string): DocumentRecord[] {
  return documentQueries.searchTitles(query);
}

export function toggleFavorite(fileHash: string): boolean {
  return documentMetadata.toggleFavorite(fileHash);
}

export function updateRating(fileHash: string, rating: number): void {
  documentMetadata.updateRating(fileHash, rating);
}

/** The cover chosen for a book, or for one file of it. */
export function setBookCover(fileHash: string, thumbnailPath: string, scope?: "book" | "file"): void {
  libraryBooks.setCover(fileHash, thumbnailPath, scope);
  coverListener?.(thumbnailPath);
}

export function updateNotes(fileHash: string, notes: string): void {
  documentMetadata.updateNotes(fileHash, notes);
}

export function updateMetadata(fileHash: string, metadata: DocumentMetadataPatch): void {
  documentMetadata.updateMetadata(fileHash, metadata);
}

/** What a file that was just added says. */
export function readMetadataFromFile(fileHash: string, metadata: DocumentMetadataPatch): void {
  libraryBooks.readFromFile(fileHash, metadata);
}

/** What the file itself says, to notice later what another program changed in it. */
export function setEmbeddedMetadata(fileHash: string, embedded: object): void {
  db.prepare("UPDATE documents SET embeddedMetadata = ? WHERE fileHash = ?").run(JSON.stringify(embedded), fileHash);
}

export function updateProcessingStatus(
  fileHash: string,
  status: "pending" | "processing" | "completed" | "failed"
): void {
  documentFiles.updateProcessingStatus(fileHash, status);
}

export function getDocumentsPendingProcessing(): DocumentRecord[] {
  return documentQueries.pendingProcessing();
}

export function updateFileSize(fileHash: string, fileSize: number): void {
  documentFiles.updateFileSize(fileHash, fileSize);
}

export function updateDocumentFileIdentity(
  oldFileHash: string,
  newFileHash: string,
  filePath: string,
  fileSize: number,
): void {
  documentFiles.updateIdentity(oldFileHash, newFileHash, filePath, fileSize);
}

export function updateTitle(fileHash: string, newTitle: string): void {
  documentMetadata.updateTitle(fileHash, newTitle);
}

export function updateAuthor(fileHash: string, author: string | null): void {
  documentMetadata.updateAuthor(fileHash, author);
}

export function deleteDocument(fileHash: string): { success: boolean; error?: string } {
  return documentFiles.remove(fileHash);
}

export function getDocumentById(id: number): DocumentRecord | undefined {
  return documentQueries.byId(id);
}

export function getFavoriteDocuments(): DocumentRecord[] {
  return documentMetadata.getFavorites();
}

export function getAllDocumentsWithCategories(): (DocumentRecord & { categories: BookCategory[] })[] {
  const docs = getAllDocuments();
  return docs.map(doc => ({
    ...doc,
    categories: getCategoriesForDocument(doc.id),
  }));
}

export function getDocumentsForBackup(): {
  id: number;
  fileHash: string;
  title: string;
  filePath: string | null;
  fileSize: number;
  numPages: number;
  currentPage: number;
  currentZoom: number | null;
  currentScroll: number | null;
  annotations: string | null;
  thumbnailPath: string | null;
  createdAt: string;
  lastOpenedAt: string;
  isSynced: number;
  isFavorite: number;
  rating: number;
  notes: string | null;
  author: string | null;
  description: string | null;
  isbn: string | null;
  publisher: string | null;
  publishDate: string | null;
  language: string | null;
  identifier: string | null;
  asin: string | null;
  subject: string | null;
  series: string | null;
  seriesIndex: string | null;
  authorSort: string | null;
  titleSort: string | null;
  category: string | null;
  processingStatus: string;
  logIds?: string[];
  categoryIds: number[];
}[] {
  const docs = getAllDocuments();
  return docs.map(doc => {
    const cats = getCategoriesForDocument(doc.id);
    return {
      ...doc,
      categoryIds: cats.map(c => c.id),
    };
  });
}

export interface DocumentCategoryRecord {
  documentId: number;
  categoryId: number;
}

export function getAllDocumentCategories(): DocumentCategoryRecord[] {
  return db.prepare<[], DocumentCategoryRecord>(`SELECT documentId, categoryId FROM document_categories`).all();
}

export type { WordIndexEntry };

export function saveWordIndex(fileHash: string, words: WordIndexEntry[]): void {
  wordIndex.save(fileHash, words);
}

export function getWordIndex(fileHash: string): WordIndexEntry[] {
  return wordIndex.list(fileHash);
}

export function getWordCount(fileHash: string, word: string): number {
  return wordIndex.count(fileHash, word);
}

export function getBookStats(fileHash: string): { totalWords: number; uniqueWords: number } | null {
  return wordIndex.stats(fileHash);
}

export function hasWordIndex(fileHash: string): boolean {
  return wordIndex.has(fileHash);
}

export function deleteWordIndex(fileHash: string): void {
  wordIndex.remove(fileHash);
}

export type { WatchFolderRecord } from "./infrastructure/sqlite-watch-folder-repository";

export function getWatchFolders(type: "watch" | "source" = "watch"): WatchFolderRecord[] {
  return watchFolders.list(type);
}

function addTypedWatchFolder(folderPath: string, label: string | undefined, type: "watch" | "source"): WatchFolderRecord {
  return watchFolders.add(folderPath, label, type);
}

export function addWatchFolder(folderPath: string, label?: string): WatchFolderRecord {
  return addTypedWatchFolder(folderPath, label, "watch");
}

export function getSourceFolders(): WatchFolderRecord[] {
  return getWatchFolders("source");
}

export function addSourceFolder(folderPath: string, label?: string): WatchFolderRecord {
  return addTypedWatchFolder(folderPath, label, "source");
}

export function removeWatchFolder(id: number): void {
  watchFolders.remove(id);
}

export function removeSourceFolder(id: number): WatchFolderRecord | undefined {
  return watchFolders.removeSource(id);
}

export function deleteDocumentsUnderPath(rootPath: string): number {
  const normalizedRoot = normalizeStoredPath(path.resolve(rootPath));
  if (!normalizedRoot) return 0;
  const docs = db.prepare<[string, string], DocumentRecord>(
    `SELECT * FROM documents
     WHERE REPLACE(filePath, '\\', '/') = ?
        OR REPLACE(filePath, '\\', '/') LIKE ?`
  ).all(normalizedRoot, `${normalizedRoot}/%`);

  for (const doc of docs) {
    deleteDocument(doc.fileHash);
  }

  return docs.length;
}

export function getWatchFolderBooks(folderPath: string): DocumentRecord[] {
  return watchFolders.books(folderPath);
}

export function getUnsyncedFolderPaths(): string[] {
  return watchFolders.unsyncedPaths();
}

export function getUnsyncedBookCount(folderPath: string): number {
  return watchFolders.unsyncedBookCount(folderPath);
}
