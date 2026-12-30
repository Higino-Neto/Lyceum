import { isWritableDeviceBook } from "../services/device-books";
import { getUsbBook } from "../services/usb-devices";
import { COVER_FRAME, isCoverCrop, type CoverCrop, type CoverMode } from "../../src/core/library/coverCrop";
import { showInFolder } from "../services/show-in-folder";
import { app, ipcMain, clipboard, ClipboardItem, nativeImage } from "electron";
import type { DocumentMetadataRepository } from "../../src/core/library/document-metadata";
import {
  getDocumentByHash,
  getDocumentByPath,
  getDocumentById,
  getDocumentsPendingProcessing,
  updateThumbnailPath,
  updateReadingStatus,
  mergeDocuments,
  unmergeDocuments,
  updateDocumentBookId,
  updateDocumentFileIdentity,
  getDocumentsByBookId,
  getDocumentByTitle,
  updateDocumentNumPages,
  saveWordIndex,
  getWordCount,
  getBookStats,
  deleteWordIndex,
} from "../local-database";
import { reopenDocument, renameBook, renameBookFile, deleteBook } from "../services/document-service";
import { cachePdfBuffer } from "../services/pdfCache";
import { registerPdfSource } from "../services/pdfSourceRegistry";
import { movePageSessions } from "../services/page-reader";
import { registerEpubSource } from "../services/epubStreamSource";
import { downloadHttpBuffer } from "../services/http-download";
import { generateThumbnailInWorker as generateThumbnail, runPdfToolInWorker } from "../workers/processingClient";
import { USER_DATA_PATH, THUMBNAILS_DIR } from "../services/file-service";
import { importableType } from "../services/catalog-formats";
import type { BookFileType } from "../services/book-file-basics";
import { processFile as processLibraryFile } from "../services/library-service";
import { announceReplacedFile, type CatalogServices } from "../app/catalog-services";
import { cleanPatch, metadataForFile } from "../services/metadata-service";
import {
  applyBookCoverInWorker,
  extractVocabularyInWorker,
  findIsbnInWorker,
  prepareCoverImageInWorker,
  writeOwnCoverInWorker,
} from "../workers/processingClient";
import { searchBookMetadataSources, type MetadataSearchField, type MetadataSearchScope } from "../../src/api/bookMetadataSearch";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { copyWindowsFilesToClipboard } from "../services/windows-file-clipboard";
import { buildLinuxFileClipboardPayload, writeLinuxFileClipboard } from "../services/linux-file-clipboard";
import { sendToMainWindow } from "../app/main-window";
import { say } from "../main-text";


function resolveDraggedDocuments(fileHashes: string[]) {
  return Array.from(new Set(fileHashes))
    .map((fileHash) => getDocumentByHash(fileHash) ?? getUsbBook(fileHash))
    .filter((doc): doc is NonNullable<ReturnType<typeof getDocumentByHash>> =>
      Boolean(doc?.filePath && fs.existsSync(doc.filePath)),
    );
}

function dissolveDegenerateLogicalGroup(bookId: string | null | undefined) {
  if (!bookId) return;
  const remaining = getDocumentsByBookId(bookId);
  if (remaining.length <= 1) {
    for (const document of remaining) {
      updateDocumentBookId(document.fileHash, null);
    }
  }
}

function getAnnotationsDirectory() {
  return path.join(USER_DATA_PATH(), "annotations");
}

function getAnnotationPageThumbnailPath(bookId: string, page: number) {
  const safeBookId = bookId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 96) || "book";
  const pageFile = `p-${String(page).padStart(5, "0")}.png`;
  return path.join(getAnnotationsDirectory(), "page-thumbnails", safeBookId, pageFile);
}

export function registerBookHandlers(documentMetadata: DocumentMetadataRepository, catalog: CatalogServices) {
  function syncMergedBookThumbnail(bookId: string | null | undefined, primaryHash: string, thumbnailPath: string | undefined | null) {
    if (!bookId || !thumbnailPath) return;
    const groupDocs = getDocumentsByBookId(bookId);
    for (const groupDoc of groupDocs) {
      if (groupDoc.fileHash !== primaryHash) {
        updateThumbnailPath(groupDoc.fileHash, thumbnailPath);
      }
    }
  }

  async function applyBookThumbnail(fileHash: string, imagePath: string, mode: CoverMode, crop?: CoverCrop) {
    if (isWritableDeviceBook(fileHash)) return catalog.deviceBooks.setCover(fileHash, imagePath, mode, crop);
    const doc = getDocumentByHash(fileHash);
    if (!doc || !doc.filePath) return { success: false, error: "Livro nao encontrado" };
    if (!fs.existsSync(doc.filePath)) return { success: false, error: "Arquivo nao encontrado" };
    if (!fs.existsSync(imagePath)) return { success: false, error: "Imagem nao encontrada" };

    const mutation = await applyBookCoverInWorker({
      filePath: doc.filePath,
      fileType: doc.fileType,
      imagePath,
      crop,
      mode,
      metadata: metadataForFile(doc),
      thumbnailsDir: THUMBNAILS_DIR(),
      currentFileHash: fileHash,
    });
    const mutationHash = mutation.fileHash || fileHash;
    if (mutation.fileResult.success && mutation.fileHash) {
      updateDocumentFileIdentity(fileHash, mutationHash, doc.filePath, mutation.fileSize || fs.statSync(doc.filePath).size);
      announceReplacedFile(fileHash, mutationHash, doc.filePath);
    }
    if (mutation.thumbnailPath) {
      updateThumbnailPath(mutationHash, mutation.thumbnailPath);
      syncMergedBookThumbnail(doc.bookId, mutationHash, mutation.thumbnailPath);
    }
    if (mutation.numPages) updateDocumentNumPages(mutationHash, mutation.numPages);
    sendToMainWindow("library:updated");
    if (mutation.fileResult.success || mutation.thumbnailPath) {
      return {
        success: true,
        /** The book itself carries it, and not only the library. */
        inFile: mutation.fileResult.success,
        fileHash: mutationHash,
        thumbnailPath: mutation.thumbnailPath,
        warnings: mutation.fileResult.success
          ? mutation.fileResult.warnings
          : [...mutation.fileResult.warnings, mutation.fileResult.error || "Capa embutida nao suportada; thumbnail atualizado."],
      };
    }
    return { success: false, error: mutation.fileResult.error || say("The cover could not be updated", "Falha ao atualizar capa") };
  }

  async function downloadCoverImage(imageUrl: string) {
    const url = new URL(imageUrl);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      throw new Error(say("Invalid cover address.", "URL de capa inválida."));
    }

    const buffer = await downloadHttpBuffer(url.toString(), {
      headers: { "User-Agent": "Lyceum/1.0 book metadata search" },
      maxBytes: 15 * 1024 * 1024,
    });

    const workspace = await fs.promises.mkdtemp(path.join(os.tmpdir(), "lyceum-cover-url-"));
    const rawPath = path.join(workspace, "source-cover");
    const coverPath = path.join(workspace, "cover.jpg");
    await fs.promises.writeFile(rawPath, buffer);
    await prepareCoverImageInWorker(rawPath, coverPath);
    return { workspace, coverPath };
  }

  ipcMain.handle("book:toggle-favorite", (_, fileHash: string) => {
    return documentMetadata.toggleFavorite(fileHash);
  });

  ipcMain.handle("book:update-rating", (_, fileHash: string, rating: number) => {
    documentMetadata.updateRating(fileHash, rating);
    catalog.metadata.markPending(fileHash);
    return true;
  });

  ipcMain.handle("book:update-notes", (_, fileHash: string, notes: string) => {
    documentMetadata.updateNotes(fileHash, notes);
    return true;
  });

  ipcMain.handle("book:update-reading-status", (_, fileHash: string, status) => {
    try {
      return { success: updateReadingStatus(fileHash, status) };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle("notes:page-thumbnail", async (_, bookId: string, page: number) => {
    try {
      const cleanPage = Math.max(1, Math.round(Number(page) || 1));
      const doc = getDocumentByHash(bookId);
      if (!doc?.filePath || doc.fileType !== "pdf") {
        return { success: false, error: "Thumbnail de pagina disponivel apenas para PDFs da biblioteca" };
      }
      if (!fs.existsSync(doc.filePath)) {
        return { success: false, error: "Arquivo PDF nao encontrado" };
      }

      const thumbnailPath = getAnnotationPageThumbnailPath(bookId, cleanPage);
      if (!fs.existsSync(thumbnailPath)) {
        fs.mkdirSync(path.dirname(thumbnailPath), { recursive: true });
        const { renderPdfPageToPng } = await import("../../src/lib/lyceum/pdf/pageRenderer");
        const rendered = await renderPdfPageToPng(doc.filePath, cleanPage, {
          scale: 0.4,
          maxDimension: 320,
        });
        fs.writeFileSync(thumbnailPath, rendered.data);
      }

      const data = fs.readFileSync(thumbnailPath).toString("base64");
      return { success: true, payload: `data:image/png;base64,${data}` };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle("book:search-metadata", async (_, source: MetadataSearchScope, query: string, field: MetadataSearchField, limit?: number) => {
    try {
      return {
        success: true,
        ...(await searchBookMetadataSources(source, query, field, limit || 12, { googleBooksKey: catalog.settings.googleBooksKey() })),
      };
    } catch (error) {
      return {
        success: false,
        results: [],
        warnings: [],
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });

  ipcMain.handle("book:find-isbn", async (_, fileHash: string) => {
    const doc = getDocumentByHash(fileHash) ?? getUsbBook(fileHash);
    if (!doc?.filePath || !fs.existsSync(doc.filePath)) return null;
    return (await findIsbnInWorker(doc.filePath, doc.fileType)).isbn;
  });

  /** `defer`: the book is on screen, so its file waits until it is closed. */
  ipcMain.handle("book:update-metadata", async (_, fileHash: string, metadata: unknown, defer = false) => {
    if (!getDocumentByHash(fileHash)) return { success: false, error: "Livro nao encontrado" };
    const { batchId, items } = await catalog.metadata.save([{ fileHash, patch: cleanPatch(metadata) }], Boolean(defer));
    const item = items.find((entry) => entry.from === fileHash);
    sendToMainWindow("library:updated");
    return {
      success: true,
      batchId,
      fileHash: item?.fileHash ?? fileHash,
      outcome: item?.outcome ?? "library",
      writtenToFile: item?.outcome === "written",
      warnings: items.flatMap((entry) => entry.warnings),
    };
  });

  ipcMain.handle("book:update-title", (_, fileHash: string, newTitle: string) => {
    documentMetadata.updateTitle(fileHash, newTitle);
    return true;
  });

  ipcMain.handle("book:rename", async (_, fileHash: string, newTitle: string, newAuthor: string) => {
    return renameBook(fileHash, newTitle, newAuthor);
  });

  ipcMain.handle("book:rename-file", (_, fileHash: string, name: string) => {
    const before = getDocumentByHash(fileHash)?.filePath;
    const result = renameBookFile(fileHash, String(name));
    if (result.success) {
      // The reader goes on asking for the file by its hash.
      if (getDocumentByHash(fileHash)?.fileType === "pdf") registerPdfSource(fileHash, result.filePath);
      if (/\.epub$/i.test(result.filePath)) registerEpubSource(fileHash, result.filePath);
      if (before) movePageSessions(before, result.filePath);
      sendToMainWindow("library:updated");
    }
    return result;
  });

  ipcMain.handle("book:start-native-drag", (event, fileHashes: string[], dragImageDataUrl?: string) => {
    const docs = resolveDraggedDocuments(fileHashes || []);
    if (docs.length === 0) return { success: false, count: 0, error: say("No file found", "Nenhum arquivo encontrado") };
    const iconPath = docs.find((doc) => doc.thumbnailPath && fs.existsSync(doc.thumbnailPath))?.thumbnailPath;
    const customIcon = dragImageDataUrl ? nativeImage.createFromDataURL(dragImageDataUrl) : nativeImage.createEmpty();
    let icon = !customIcon.isEmpty()
      ? customIcon
      : iconPath
        ? nativeImage.createFromPath(iconPath)
        : nativeImage.createEmpty();
    // Linux drag targets reject an empty icon. A tiny transparent image keeps
    // the native file drag valid when a document has no generated thumbnail.
    if (icon.isEmpty()) {
      icon = nativeImage.createFromDataURL(
        "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLxYQAAAABJRU5ErkJggg==",
      );
    }
    event.sender.startDrag({
      file: docs[0].filePath,
      files: docs.map((doc) => doc.filePath),
      icon,
    });
    return { success: true, count: docs.length };
  });

  ipcMain.handle("book:copy-files", async (_, fileHashes: string[]) => {
    const docs = resolveDraggedDocuments(fileHashes || []);
    const paths = docs.map((doc) => doc.filePath);
    if (paths.length === 0) return { success: false, count: 0, error: say("No file found", "Nenhum arquivo encontrado") };
    try {
      if (process.platform === "win32") {
        await copyWindowsFilesToClipboard(paths);
      } else if (process.platform === "linux") {
        await writeLinuxFileClipboard(clipboard, buildLinuxFileClipboardPayload(paths), ClipboardItem);
      } else {
        // Sync on Electron 22 (Legacy), a Promise on Electron 44+.
        await clipboard.writeText(paths.join("\n"));
      }
      return { success: true, count: paths.length };
    } catch (error) {
      await Promise.resolve(clipboard.writeText(paths.join("\n"))).catch(() => undefined);
      return { success: false, count: paths.length, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle("book:delete", (_, fileHash: string, deleteFile?: boolean) => {
    const previousBookId = getDocumentByHash(fileHash)?.bookId;
    const result = deleteBook(fileHash, deleteFile);
    if (result.success) dissolveDegenerateLogicalGroup(previousBookId);
    return result;
  });

  ipcMain.handle("book:get-by-id", (_, id: number) => {
    return getDocumentById(id);
  });

  ipcMain.handle("book:get-favorites", () => {
    return documentMetadata.getFavorites();
  });

  ipcMain.handle("book:process-pending", async () => {
    const pending = getDocumentsPendingProcessing();
    for (const doc of pending) {
      await processLibraryFile(doc.filePath);
    }
    return { processed: pending.length };
  });

  ipcMain.handle("book:regenerate-thumbnail", async (_, fileHash: string) => {
    if (isWritableDeviceBook(fileHash)) {
      return catalog.deviceBooks.restoreCover(fileHash).catch((error: unknown) => ({ success: false, error: String(error) }));
    }
    const doc = getDocumentByHash(fileHash);
    if (!doc) return { success: false, error: "Document not found" };
    try {
      const fileType = importableType(doc.filePath) ?? (doc.fileType as BookFileType);
      const thumbnailPath = await generateThumbnail(doc.filePath, fileHash, {
        thumbnailsDir: THUMBNAILS_DIR(), force: true, firstPage: true, fileType, logPrefix: "[BooksHandler]",
      });
      if (thumbnailPath) {
        updateThumbnailPath(fileHash, thumbnailPath);
        syncMergedBookThumbnail(doc.bookId, fileHash, thumbnailPath);
        return { success: true, thumbnailPath };
      }
      return { success: false, error: "Failed to generate thumbnail" };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle("book:update-book-id", (_, fileHash: string, bookId: string) => {
    updateDocumentBookId(fileHash, bookId);
    return { success: true };
  });

  ipcMain.handle("book:remove-from-group", (_, fileHash: string) => {
    const doc = getDocumentByHash(fileHash);
    if (!doc) return { success: false, error: "Livro nao encontrado" };
    const previousBookId = doc.bookId;
    updateDocumentBookId(fileHash, null);
    dissolveDegenerateLogicalGroup(previousBookId);
    sendToMainWindow("library:updated");
    return { success: true };
  });

  ipcMain.handle("book:get-by-book-id", (_, bookId: string) => {
    return getDocumentsByBookId(bookId);
  });

  ipcMain.handle("book:merge", (_, fileHashes: string[]) => {
    const docsByHash = new Map<string, NonNullable<ReturnType<typeof getDocumentByHash>>>();
    for (const fileHash of new Set(fileHashes)) {
      const document = getDocumentByHash(fileHash);
      if (!document) continue;
      docsByHash.set(document.fileHash, document);
      if (document.bookId) {
        for (const groupedDocument of getDocumentsByBookId(document.bookId)) {
          docsByHash.set(groupedDocument.fileHash, groupedDocument);
        }
      }
    }
    const docs = Array.from(docsByHash.values());
    const existingBookId = docs.find((doc) => doc.bookId)?.bookId;
    const bookId = existingBookId || `local-${randomUUID()}`;
    const result = mergeDocuments(docs.map((doc) => doc.fileHash), bookId);
    if (result.success) {
      sendToMainWindow("library:updated");
    }
    return result;
  });

  ipcMain.handle("book:get-by-title", (_, title: string) => {
    return getDocumentByTitle(title);
  });

  ipcMain.handle("book:show-in-folder", (_, filePath: string) => {
    const doc = getDocumentByPath(filePath);
    const resolvedPath = doc?.filePath || filePath;
    if (!resolvedPath || !fs.existsSync(resolvedPath)) return false;
    void showInFolder(resolvedPath);
    return true;
  });

  ipcMain.handle("book:unmerge", (_, bookId: string) => {
    if (!bookId) return { success: false, documents: [], error: "Identificador da mesclagem ausente" };
    const documents = unmergeDocuments(bookId);
    if (documents.length === 0) {
      return { success: false, documents: [], error: "Mesclagem nao encontrada" };
    }
    sendToMainWindow("library:updated");
    return { success: true, documents };
  });

  ipcMain.handle("book:extract-vocabulary", async (_, fileHash: string) => {
    const doc = getDocumentByHash(fileHash);
    if (!doc) return { success: false, error: "Document not found" };
    if (doc.fileType !== "epub") return { success: false, error: "Vocabulary extraction only supported for EPUB files" };
    if (!fs.existsSync(doc.filePath)) return { success: false, error: "File not found" };
    try {
      const words = await extractVocabularyInWorker(doc.filePath);
      const totalWords = words.reduce((sum, w) => sum + w.count, 0);
      saveWordIndex(fileHash, words);
      return { success: true, totalWords, uniqueWords: words.length };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle("book:get-vocabulary-stats", (_, fileHash: string) => {
    const stats = getBookStats(fileHash);
    return stats ? { hasIndex: true, ...stats } : { hasIndex: false, totalWords: 0, uniqueWords: 0 };
  });

  ipcMain.handle("book:get-word-count", (_, fileHash: string, word: string) => {
    const count = getWordCount(fileHash, word);
    return { word: word.toLowerCase(), count };
  });

  ipcMain.handle("book:delete-vocabulary", (_, fileHash: string) => {
    deleteWordIndex(fileHash);
    return { success: true };
  });

  ipcMain.handle("pdf:reopen", async (_, filePath?: string, fileHash?: string, metadataOnly = false) => {
    const result = await reopenDocument(filePath, fileHash, metadataOnly);
    if (result?.fileType === "pdf" && result.fileHash && (result.readerPath || result.filePath)) {
      registerPdfSource(result.fileHash, result.readerPath || result.filePath!);
    }
    if (result?.fileType === "epub" && result.fileHash && (result.readerPath || result.filePath)) {
      registerEpubSource(result.fileHash, result.readerPath || result.filePath!);
    }
    if (result?.fileBuffer && result.fileHash && !result.filePath) {
      cachePdfBuffer(result.fileHash, result.fileBuffer);
    }
    sendToMainWindow("library:updated");
    return result;
  });

  /** The shape of the page a cover goes on: the first of a PDF, or that of the library. */
  ipcMain.handle("book:cover-frame", async (_, fileHash: string): Promise<number> => {
    const doc = getDocumentByHash(fileHash) ?? getUsbBook(fileHash);
    if (!doc || doc.fileType !== "pdf") return COVER_FRAME;
    try {
      const response = await runPdfToolInWorker({ operation: "thumbnails", input: { filePath: doc.filePath, pages: [1], maxDimension: 200 } });
      const page = response.operation === "thumbnails" ? response.thumbnails[0] : undefined;
      return page && page.width > 0 && page.height > 0 ? page.width / page.height : COVER_FRAME;
    } catch {
      return COVER_FRAME;
    }
  });

  // Covers being chosen: they go away with the app.
  let coversFolder: string | null = null;
  const chosenCover = async (name: string) => {
    if (!coversFolder || !fs.existsSync(coversFolder)) {
      const folder = coversFolder = await fs.promises.mkdtemp(path.join(os.tmpdir(), "lyceum-covers-"));
      app.once("will-quit", () => fs.rmSync(folder, { recursive: true, force: true }));
    }
    return path.join(coversFolder, `${name}.jpg`);
  };

  /** The cover the file has, at its full size, without changing the one of the library. */
  ipcMain.handle("book:own-cover", async (_, fileHash: string): Promise<string | null> => {
    const doc = getDocumentByHash(fileHash) ?? getUsbBook(fileHash);
    if (!doc?.filePath || !fs.existsSync(doc.filePath)) return null;
    const output = await chosenCover(doc.fileHash.replace(":", "-"));
    const type = importableType(doc.filePath) ?? doc.fileType ?? "pdf";
    return await writeOwnCoverInWorker(doc.filePath, type, output).catch(() => false) ? output : null;
  });

  /** A cover of the web as a file, to be adjusted before it is used. */
  ipcMain.handle("book:web-cover", async (_, imageUrl: string): Promise<string | null> => {
    let workspace: string | undefined;
    try {
      const downloaded = await downloadCoverImage(imageUrl);
      workspace = downloaded.workspace;
      const output = await chosenCover(randomUUID());
      await fs.promises.copyFile(downloaded.coverPath, output);
      return output;
    } catch {
      return null;
    } finally {
      if (workspace) await fs.promises.rm(workspace, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  ipcMain.handle("pdf:set-thumbnail", async (_, fileHash: string, imagePath: string, mode: CoverMode, crop: unknown) => {
    try {
      return await applyBookThumbnail(fileHash, imagePath, mode, isCoverCrop(crop) ? crop : undefined);
    } catch (error: unknown) {
      return { success: false, error: (error as Error).message || say("The PDF could not be changed", "Erro ao modificar PDF") };
    }
  });

  ipcMain.handle("book:set-thumbnail-from-url", async (_, fileHash: string, imageUrl: string, mode: CoverMode) => {
    let workspace: string | undefined;
    try {
      const downloaded = await downloadCoverImage(imageUrl);
      workspace = downloaded.workspace;
      return await applyBookThumbnail(fileHash, downloaded.coverPath, mode);
    } catch (error: unknown) {
      return { success: false, error: (error as Error).message || say("The cover could not be downloaded", "Erro ao baixar capa") };
    } finally {
      if (workspace) {
        fs.promises.rm(workspace, { recursive: true, force: true }).catch(() => {});
      }
    }
  });
}
