/** Watches the library folders and imports, updates or forgets books as files appear and disappear. */
import chokidar, { FSWatcher } from "chokidar";
import { deleteDocument, getDocumentByPath, getSourceFolders } from "../local-database";
import { catalogType } from "./catalog-formats";
import { watchIgnoreFor } from "./watcher-ignores";
import { hashFile } from "../workers/processingClient";
import { sendToMainWindow } from "../app/main-window";
import fs from "fs";
import { LIBRARY_PATH } from "./file-service";
import { processFile as indexBook } from "./library-service";

let fileWatcher: FSWatcher | null = null;

async function processFile(filePath: string): Promise<void> {
  try {
    // Browsers hold the name of a download with an empty file, and fill it at the end.
    if (fs.statSync(filePath).size === 0) return;
  } catch {
    return;
  }
  await indexBook(filePath);
  sendToMainWindow("library:updated");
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
    if (catalogType(filePath)) {
      console.log("[Main] New book detected:", filePath);
      processFile(filePath);
    }
  });

  // The end of a download, or a book another program saved.
  fileWatcher.on("change", (filePath) => {
    if (catalogType(filePath)) void processFile(filePath);
  });

  fileWatcher.on("unlink", async (filePath) => {
    if (catalogType(filePath)) {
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
