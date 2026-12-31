/** Follows the library folders while the app is open. */
import fs from "node:fs";
import chokidar, { type FSWatcher } from "chokidar";
import { watchIgnoreFor } from "./watcher-ignores";
import { getLibraryRoots, isWithinRoot } from "./library-roots";
import { type FolderChangedPayload, notifyFolderChanged } from "./library-events";
import { invalidateFolderStructureCache } from "./library-folders";

let folderWatcher: FSWatcher | null = null;
let folderWatchDebounce: ReturnType<typeof setTimeout> | null = null;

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
