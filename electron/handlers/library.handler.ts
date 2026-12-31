import { app, ipcMain, BrowserWindow, shell } from "electron";
import { openPathDetached } from "../services/open-path";
import { suggestSourceFolders } from "../services/source-folder-suggestions";
import {
  listDocuments,
  getDocumentFolderCounts,
  getLibraryOverview,
  getDocumentByHash,
  getCategories,
  updateDocumentPath,
  updateDocumentSyncStatus,
  updateThumbnailPath,
  searchDocuments,
  getSourceFolders,
  getWatchFolders,
  setCoverListener,
} from "../local-database";
import { resyncLibrary, queueThumbnailGeneration, queueAllThumbnailRegeneration } from "../services/library-service";
import {
  setLibraryChangeEmitter,
  setNotificationEmitter,
  notifyFolderChanged,
  setFolderChangeEmitter,
} from "../services/library-events";
import {
  getFolderStructureAsync,
  getAllFoldersFlatAsync,
  getFolderChildrenAsync,
  getFolderStatsAsync,
} from "../services/library-folders";
import { getLibraryRoots, resolveManagedFolderPath } from "../services/library-roots";
import {
  refreshLibraryPathWatcher,
  stopLibraryPathWatcher,
  scheduleLibraryPathWatcher,
} from "../services/library-folder-watch";
import {
  LIBRARY_PATH,
  USER_DATA_PATH,
  THUMBNAILS_DIR,
  resolveLibraryRelativePath,
  getUniqueFilePath,
  moveFileAcrossDevices,
  inferBookFileTypeFromPath,
} from "../services/file-service";
import type { BookFileType } from "../services/book-file-basics";
import { generateThumbnailInWorker as generateThumbnail } from "../workers/processingClient";
import {
  addManagedSourceFolder,
  copyManagedBooks,
  createManagedFolder,
  deleteManagedFolder,
  deleteManagedFolders,
  getManagedWatchFolderBookCount,
  listManagedWatchFolders,
  moveManagedBook,
  moveManagedFolder,
  renameManagedFolder,
  removeManagedSourceFolder,
  removeManagedWatchFolder,
} from "../services/folder-service";
import fs from "node:fs";
import path from "node:path";
import { sendToMainWindow } from "../app/main-window";

let refreshFileWatchers: (() => void) | null = null;

/** Delay before the folder watcher walks the library (kept off the first screen). */
const LIBRARY_WATCH_START_DELAY_MS = 8_000;

/** Points library events at the main window (or stops them when it closes). */
export function setWindow(w: BrowserWindow | null) {
  setLibraryChangeEmitter(w ? () => w.webContents.send("library:updated") : null);
  setCoverListener(w ? (thumbnailPath) => w.webContents.send("cover:changed", thumbnailPath) : null);
  setNotificationEmitter(w ? (n) => w.webContents.send("library:notification", n) : null);
  setFolderChangeEmitter(w ? (payload) => w.webContents.send("folder:changed", payload) : null);
  if (w) {
    scheduleLibraryPathWatcher(LIBRARY_WATCH_START_DELAY_MS);
  } else {
    stopLibraryPathWatcher();
  }
}

export function setFileWatcherRefresh(callback: (() => void) | null) {
  refreshFileWatchers = callback;
}

function emitLibraryUpdated(result: { success?: boolean }) {
  if (result.success) {
    notifyFolderChanged();
    sendToMainWindow("library:updated");
  }
}

/** Watchers still point at the old path after a source root is renamed or moved. */
function followRenamedSourceRoot(result: { success?: boolean; sourceRootChanged?: boolean }) {
  if (!result.success || !result.sourceRootChanged) return;
  refreshFileWatchers?.();
  refreshLibraryPathWatcher();
}

export function registerLibraryHandlers() {
  ipcMain.handle("library:get-path", () => {
    return LIBRARY_PATH();
  });

  ipcMain.handle("thumbnail:ensure-many", async (_, requests) => {
    return queueThumbnailGeneration(Array.isArray(requests) ? requests.slice(0, 96) : []);
  });

  ipcMain.handle("thumbnail:regenerate-all", async () => {
    return queueAllThumbnailRegeneration();
  });

  ipcMain.handle("library:resync", async () => {
    const result = await resyncLibrary();
    notifyFolderChanged();
    sendToMainWindow("library:updated");
    return result;
  });

  ipcMain.handle("library:get-categories", () => {
    return getCategories();
  });

  ipcMain.handle("library:search-local", (_, query: string) => {
    return searchDocuments(query);
  });

  ipcMain.handle("library:list-books", (_, query) => {
    return listDocuments(query);
  });

  ipcMain.handle("library:get-folder-book-counts", () => {
    return getDocumentFolderCounts();
  });

  ipcMain.handle("library:overview", (_, folderPath: unknown, includeSubfolders: unknown) =>
    getLibraryOverview(typeof folderPath === "string" && folderPath ? folderPath : null, includeSubfolders === true));

  ipcMain.handle("library:open-folder", async (_, folderPath: unknown) => {
    const wanted = typeof folderPath === "string" && folderPath ? folderPath : null;
    const watched = wanted && getWatchFolders().find((folder) => folder.path === wanted);
    const libraryPath = watched ? watched.path : resolveManagedFolderPath(wanted).targetDir;
    // Ensure directory exists
    try {
      const fs = await import("node:fs");
      if (!fs.existsSync(libraryPath)) {
        fs.mkdirSync(libraryPath, { recursive: true });
      }
    } catch (fsError) {
      console.error("[LibraryHandler] Could not ensure library directory:", fsError);
    }
    const error = await openPathDetached(libraryPath);
    if (error) throw new Error(error);
    return libraryPath;
  });

  ipcMain.handle("library:sync-document", async (_, fileHash: string, action: "move" | "copy", category?: string) => {
    const doc = getDocumentByHash(fileHash);
    if (!doc) return { success: false, error: "Document not found" };

    try {
      const targetDir = resolveLibraryRelativePath(category);
      if (!fs.existsSync(targetDir)) {
        fs.mkdirSync(targetDir, { recursive: true });
      }

      const fileName = path.basename(doc.filePath);
      const targetPath = getUniqueFilePath(targetDir, fileName);

      if (action === "move") {
        moveFileAcrossDevices(doc.filePath, targetPath);
      } else {
        fs.copyFileSync(doc.filePath, targetPath);
      }

      if (doc.thumbnailPath && fs.existsSync(doc.thumbnailPath)) {
        const thumbFileName = path.basename(doc.thumbnailPath);
        const targetThumbPath = path.join(USER_DATA_PATH(), "thumbnails", thumbFileName);
        if (action === "move") {
          moveFileAcrossDevices(doc.thumbnailPath, targetThumbPath);
        } else {
          fs.copyFileSync(doc.thumbnailPath, targetThumbPath);
        }
        updateDocumentPath(fileHash, targetPath);
        updateDocumentSyncStatus(fileHash, true, category);
      } else {
        updateDocumentPath(fileHash, targetPath);
        updateDocumentSyncStatus(fileHash, true, category);
        const newThumbnail = await generateThumbnail(targetPath, fileHash, {
          thumbnailsDir: THUMBNAILS_DIR(), force: false,
          fileType: inferBookFileTypeFromPath(targetPath) as BookFileType,
          logPrefix: "[LibraryHandler]",
        });
        if (newThumbnail) updateThumbnailPath(fileHash, newThumbnail);
      }

      sendToMainWindow("library:updated");
      return { success: true, newPath: targetPath };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle("library:get-folder-structure", async (_, rootPath?: string | null) => {
    if (!rootPath) return getFolderStructureAsync(LIBRARY_PATH());
    const root = getLibraryRoots().find((candidate) => path.resolve(candidate.path) === path.resolve(rootPath));
    if (!root) return [];
    return getFolderStructureAsync(root.path, root.type === "source");
  });

  ipcMain.handle("library:get-folder-structure-cached", async (_, rootPath?: string | null) => {
    if (!rootPath) return getFolderStructureAsync(LIBRARY_PATH());
    const root = getLibraryRoots().find((candidate) => path.resolve(candidate.path) === path.resolve(rootPath));
    if (!root) return [];
    return getFolderStructureAsync(root.path, root.type === "source");
  });

  ipcMain.handle("library:get-folder-children", async (_, parentPath: string | null = null) => {
    return getFolderChildrenAsync(parentPath);
  });

  ipcMain.handle("library:get-folder-stats", async (_, folderPath: string | null = null) => {
    return getFolderStatsAsync(folderPath);
  });

  ipcMain.handle("library:get-library-roots", () => {
    return getLibraryRoots();
  });

  ipcMain.handle("library:get-all-folders", () => {
    return getAllFoldersFlatAsync(LIBRARY_PATH());
  });

  ipcMain.handle("library:create-folder", async (_, folderName: string, parentPath: string | null = null) => {
    const result = createManagedFolder(folderName, parentPath);
    emitLibraryUpdated(result);
    return result;
  });

  ipcMain.handle("library:rename-folder", async (_, oldPath: string, newName: string) => {
    const result = renameManagedFolder(oldPath, newName);
    followRenamedSourceRoot(result);
    emitLibraryUpdated(result);
    return result;
  });

  const trashFolder = (folderPath: string) => shell.trashItem(folderPath);

  ipcMain.handle("library:delete-folder", async (_, folderPath: string, force = false) => {
    const result = await deleteManagedFolder(folderPath, force, { trash: trashFolder });
    emitLibraryUpdated(result);
    return result;
  });

  ipcMain.handle("library:delete-folders", async (_, folderPaths: string[]) => {
    const paths = Array.isArray(folderPaths)
      ? folderPaths.filter((value): value is string => typeof value === "string" && value.length > 0)
      : [];
    const result = await deleteManagedFolders(paths, { trash: trashFolder });
    emitLibraryUpdated(result);
    return result;
  });

  ipcMain.handle("library:move-folder", async (_, sourcePath: string, targetPath: string | null) => {
    const result = moveManagedFolder(sourcePath, targetPath);
    followRenamedSourceRoot(result);
    emitLibraryUpdated(result);
    return result;
  });

  ipcMain.handle("library:move-book", async (_, fileHash: string, targetFolderPath: string | null) => {
    const result = moveManagedBook(fileHash, targetFolderPath);
    emitLibraryUpdated(result);
    return result;
  });

  ipcMain.handle("library:copy-books", async (_, fileHashes: string[], targetFolderPath: string | null) => {
    const result = await copyManagedBooks(fileHashes, targetFolderPath);
    emitLibraryUpdated(result);
    return result;
  });

  ipcMain.handle("library:get-watch-folders", () => {
    return listManagedWatchFolders();
  });

  ipcMain.handle("library:remove-watch-folder", (_, id: number) => {
    const result = removeManagedWatchFolder(id);
    emitLibraryUpdated(result);
    return result;
  });

  ipcMain.handle("library:add-source-folder", async (_, folderPath: string, label?: string) => {
    const result = await addManagedSourceFolder(folderPath, label);
    if (result.success) {
      refreshFileWatchers?.();
      refreshLibraryPathWatcher();
    }
    emitLibraryUpdated(result);
    return result;
  });

  // Opt-in smart search: the renderer asks the user before calling this.
  let suggestionScan: ReturnType<typeof suggestSourceFolders> | null = null;
  ipcMain.handle("library:suggest-source-folders", async () => {
    if (!suggestionScan) {
      suggestionScan = suggestSourceFolders({
        roots: [app.getPath("home")],
        excludedPaths: [
          LIBRARY_PATH(),
          app.getPath("userData"),
          ...getSourceFolders().map((folder) => folder.path),
          ...getWatchFolders().map((folder) => folder.path),
        ],
      }).finally(() => {
        suggestionScan = null;
      });
    }
    try {
      return { success: true as const, ...(await suggestionScan) };
    } catch (error) {
      return { success: false as const, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle("library:remove-source-folder", (_, id: number) => {
    const result = removeManagedSourceFolder(id);
    if (result.success) {
      refreshFileWatchers?.();
      refreshLibraryPathWatcher();
    }
    emitLibraryUpdated(result);
    return result;
  });

  ipcMain.handle("library:get-watch-folder-book-count", (_, folderPath: string) => {
    return getManagedWatchFolderBookCount(folderPath);
  });
}
