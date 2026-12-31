/** The folder tree: names, counts and the short cache in front of the disk. */
import fs from "node:fs";
import path from "node:path";
import { LIBRARY_PATH } from "./file-service";
import { catalogType } from "./catalog-formats";
import { safeStat, safeReadDir, resolveManagedFolderPath, getAllBookFilesAsync } from "./library-roots";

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

const FOLDER_STRUCTURE_CACHE_LIMIT = 8;
const folderStructureCache = new Map<string, {
  rootMtime: number;
  value: FolderInfo[];
}>();

function normalizeCachePath(filePath: string): string {
  return path.resolve(filePath).replace(/\\/g, "/");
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

function listCatalogFiles(directory: string): string[] {
  return safeReadDir(directory).flatMap((item) => {
    const fullPath = path.join(directory, item.name);
    if (isVisibleDirectory(item)) return listCatalogFiles(fullPath);
    return item.isFile() && catalogType(fullPath) ? [fullPath] : [];
  });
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
