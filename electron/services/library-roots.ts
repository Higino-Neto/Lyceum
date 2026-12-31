/** The folders the library is made of, and how a path is read inside them. */
import fs from "node:fs";
import path from "node:path";
import { getSourceFolders, type WatchFolderRecord } from "../local-database";
import { LIBRARY_PATH } from "./file-service";
import { catalogType } from "./catalog-formats";

export interface LibraryRootInfo {
  id: number | null;
  type: "library" | "source";
  label: string;
  path: string;
}

export function normalizePathForCompare(filePath: string): string {
  return path.resolve(filePath).replace(/\\/g, "/").toLowerCase();
}

export function safeStat(targetPath: string): fs.Stats | null {
  try {
    return fs.statSync(targetPath);
  } catch {
    return null;
  }
}

export function safeReadDir(dirPath: string): fs.Dirent[] {
  try {
    return fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return [];
  }
}

export function isWithinRoot(rootPath: string, targetPath: string): boolean {
  const relative = path.relative(path.resolve(rootPath), path.resolve(targetPath));
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

export function categoryForFile(filePath: string, rootPath: string): string | undefined {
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

export function sourceRootForPath(filePath: string): WatchFolderRecord | undefined {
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

export async function getAllBookFilesAsync(dir: string): Promise<string[]> {
  const results: string[] = [];
  let items: fs.Dirent[];
  try {
    items = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch (error) {
    console.warn("[LibraryService] Folder not read:", dir, error);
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
