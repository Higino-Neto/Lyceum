import path from "node:path";
import type { Stats } from "node:fs";
import { ALL_BOOK_EXTENSIONS } from "./file-service";

/**
 * OS file explorer artifacts written when the managed folder is opened outside
 * the app (Explorer, Nautilus, Dolphin, Finder…); without ignoring them the
 * watcher storms the renderer with changes right after "Open library folder".
 */
const IGNORED_NAMES = new Set(["thumbs.db", "desktop.ini", ".ds_store", "node_modules", "$recycle.bin"]);
const TEMPORARY_FILE = /\.(tmp|temp|partial|crdownload|part)$/i;

/**
 * `ignored` filter for the library/source-folder watchers. chokidar 4+ no
 * longer understands glob strings, so the old "**\/.*"-style patterns matched
 * nothing and every file (images, archives, a whole Downloads folder) got its
 * own fs.watch handle, walked on every launch on the main thread. Only folders
 * and book files are watched now:
 * - hidden files and folders, OS artifacts and temporary/partial downloads
 *   are ignored;
 * - files that are not books are ignored once chokidar has their stats.
 */
export function isIgnoredWatchPath(filePath: string, stats?: Stats): boolean {
  const name = path.basename(filePath);
  if (!name) return false;
  if (name.startsWith(".")) return true;
  if (IGNORED_NAMES.has(name.toLowerCase())) return true;
  if (TEMPORARY_FILE.test(name)) return true;
  if (stats?.isFile()) return !ALL_BOOK_EXTENSIONS.has(path.extname(name).toLowerCase());
  return false;
}

/** The filter above, except that the watched roots themselves are never ignored. */
export function watchIgnoreFor(roots: string[]): (filePath: string, stats?: Stats) => boolean {
  const rootSet = new Set(roots.map((root) => path.resolve(root)));
  return (filePath, stats) => !rootSet.has(path.resolve(filePath)) && isIgnoredWatchPath(filePath, stats);
}
