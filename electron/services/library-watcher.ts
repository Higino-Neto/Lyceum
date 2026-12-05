/** Watches the library folders and imports, updates or forgets books as files appear and disappear. */
import path from "node:path";
import chokidar, { FSWatcher } from "chokidar";
import {
  addDocument,
  getDocumentByHash,
  updateDocumentPath,
  updateDocumentNumPages,
  updateDocumentSyncStatus,
  updateThumbnailPath,
  updateMetadata,
  updateProcessingStatus,
  updateFileSize,
  deleteDocument,
  getDocumentByPath,
  getSourceFolders,
} from "../local-database";
import { isPdfMagicBytesValid, toStoredMetadata, type BookFileType } from "./document-processing";
import { watchIgnoreFor } from "./watcher-ignores";
import { hashFile, inspectBookFile } from "../workers/processingClient";
import { sendToMainWindow } from "../app/main-window";
import fs from "fs";
import { LIBRARY_PATH, THUMBNAILS_DIR, isPathWithin } from "./file-service";

let fileWatcher: FSWatcher | null = null;

async function processFile(filePath: string): Promise<void> {
  try {
    if (!fs.existsSync(filePath)) return;

    const lowerPath = filePath.toLowerCase();
    const isPdf = lowerPath.endsWith(".pdf");
    const isEpub = lowerPath.endsWith(".epub");
    const isCbz = lowerPath.endsWith(".cbz");
    const isAzw3 = lowerPath.endsWith(".azw3");
    const isKfx = lowerPath.endsWith(".kfx");
    const isDocx = lowerPath.endsWith(".docx");
    if (!isPdf && !isEpub && !isCbz && !isAzw3 && !isKfx && !isDocx) return;
    // Office writes a lock file ("~$name.docx") beside every open document.
    if (path.basename(filePath).startsWith("~$")) return;
    const fileType: BookFileType = isCbz ? "cbz" : isEpub ? "epub" : isAzw3 ? "azw3" : isKfx ? "kfx" : isDocx ? "docx" : "pdf";

    // First check if document exists by path (handles file modifications that change hash)
    const existingByPath = getDocumentByPath(filePath);
    
    const inspection = await inspectBookFile({
      filePath,
      fileType,
      thumbnailsDir: THUMBNAILS_DIR(),
      includeMetadata: true,
      includeThumbnail: true,
    });
    const { fileHash, numPages = 1, metadata, thumbnailPath } = inspection;
    const existing = existingByPath || getDocumentByHash(fileHash);

    // If document exists with same path but different hash (file was modified), update the hash
    if (existingByPath && existingByPath.fileHash !== fileHash) {
      // Update the document with new hash but keep the same record
      updateDocumentPath(fileHash, filePath);
    }

    if (existing && existing.processingStatus === "completed") {
      // Only generate thumbnail if missing; never force-delete existing ones
      if (thumbnailPath) {
        updateThumbnailPath(fileHash, thumbnailPath);
      } else if (isPdf && !isPdfMagicBytesValid(filePath)) {
        console.warn(`[Main] PDF appears corrupted: ${filePath}`);
        updateProcessingStatus(fileHash, "failed");
        sendToMainWindow("library:updated");
      }
      updateDocumentNumPages(fileHash, numPages);
      return;
    }

    if (existing && existing.processingStatus === "failed" && isPdf && !isPdfMagicBytesValid(filePath)) {
      sendToMainWindow("library:updated");
      return;
    }

    if (existing) {
      updateProcessingStatus(fileHash, "processing");
    }

    const sourceRoot = getSourceFolders().find((folder) => isPathWithin(folder.path, filePath));
    const rootPath = sourceRoot?.path || LIBRARY_PATH();
    const relativePath = path.relative(rootPath, filePath);
    const pathParts = relativePath.split(path.sep);
    const category = pathParts.length > 1 ? pathParts[0] : null;

    const stats = { size: inspection.fileSize };

    if (existing) {
      if (thumbnailPath) {
        updateThumbnailPath(fileHash, thumbnailPath);
      }
      updateFileSize(fileHash, stats.size);
      if (metadata) {
        updateMetadata(fileHash, toStoredMetadata(metadata));
      }
      updateProcessingStatus(fileHash, "completed");
    } else {
      const ext = isCbz ? ".cbz" : isEpub ? ".epub" : ".pdf";
      const title = path.basename(filePath, ext);
      addDocument(
        title,
        filePath,
        fileHash,
        thumbnailPath || undefined,
        numPages || 1,
        fileType,
      );
      
      const newDoc = getDocumentByHash(fileHash);
      if (newDoc) {
        updateFileSize(fileHash, stats.size);
        if (metadata) {
          updateMetadata(fileHash, toStoredMetadata(metadata));
        }
        updateDocumentSyncStatus(fileHash, true, category || undefined);
        updateProcessingStatus(fileHash, "completed");
      }
    }
    
    sendToMainWindow("library:updated");
  } catch (error) {
    console.error("[Main] Error processing file:", error);
    const { fileHash } = await hashFile(filePath);
    const existing = getDocumentByHash(fileHash);
    if (existing) {
      updateProcessingStatus(fileHash, "failed");
    }
  }
}

export function setupFileWatcher() {
  const libraryPath = LIBRARY_PATH();
  const watchedPaths = [
    libraryPath,
    ...getSourceFolders()
      .map((folder) => folder.path)
      .filter((folderPath) => fs.existsSync(folderPath)),
  ];
  
  if (fileWatcher) {
    fileWatcher.close();
  }

  if (!fs.existsSync(libraryPath)) {
    fs.mkdirSync(libraryPath, { recursive: true });
  }

  fileWatcher = chokidar.watch(watchedPaths, {
    persistent: true,
    ignoreInitial: true,
    depth: 99,
    ignorePermissionErrors: true,
    ignored: watchIgnoreFor(watchedPaths),
    awaitWriteFinish: {
      stabilityThreshold: 1000,
      pollInterval: 100,
    },
  });

  fileWatcher.on("add", (filePath) => {
    const isBook = [".pdf", ".epub", ".mobi", ".azw", ".azw3", ".azw4", ".kfx", ".prc", ".cbz"]
      .includes(path.extname(filePath).toLowerCase());
    if (isBook) {
      console.log("[Main] New book detected:", filePath);
      processFile(filePath);
    }
  });

  fileWatcher.on("unlink", async (filePath) => {
    const isBook = [".pdf", ".epub", ".mobi", ".azw", ".azw3", ".azw4", ".kfx", ".prc", ".cbz"]
      .includes(path.extname(filePath).toLowerCase());
    if (isBook) {
      console.log("[Main] Book removed:", filePath);
      // Try to find by path first (most reliable)
      const doc = getDocumentByPath(filePath);
      if (doc) {
        const result = deleteDocument(doc.fileHash);
        if (result.success) {
          console.log("[Main] Document deleted from DB:", doc.fileHash);
          sendToMainWindow("library:updated");
        }
        return;
      }
      // Fallback: try hash but handle errors gracefully
      try {
        if (fs.existsSync(filePath)) {
          return; // File still exists, maybe a rename
        }
        const { fileHash } = await hashFile(filePath);
        const result = deleteDocument(fileHash);
        if (result.success) {
          console.log("[Main] Document deleted from DB:", fileHash);
          sendToMainWindow("library:updated");
        }
      } catch {
        // File doesn't exist or can't be read - ignore
        console.log("[Main] Could not process unlink event:", filePath);
      }
    }
  });

  fileWatcher.on("error", (error) => {
    console.error("[Main] File watcher error:", error);
  });

  console.log("[Main] File watcher setup for:", watchedPaths);
}
