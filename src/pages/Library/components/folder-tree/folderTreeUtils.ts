import type { FolderInfo } from "../../../../types/LibraryTypes";
import type { DocumentRecord } from "../../../../types/ReadingTypes";
import type { FlatFolderNode, FolderTreeListItem } from "./types";

export function normalizeAbsolutePath(value: string) {
  return value.replace(/\\/g, "/").replace(/\/+$/g, "").toLowerCase();
}

export function isAbsoluteLike(value: string) {
  return /^[a-zA-Z]:[\\/]/.test(value) || value.startsWith("/") || value.startsWith("\\\\");
}

export function visibleFolders(folders: FolderInfo[]): FolderInfo[] {
  return folders
    .filter((folder) => !folder.name.startsWith("."))
    .map((folder) => ({
      ...folder,
      subfolders: visibleFolders(folder.subfolders),
    }));
}

export function countDocsInFolder(
  folderPath: string | null,
  libraryPath: string,
  documents: DocumentRecord[],
  includeNested = true,
) {
  if (!libraryPath || documents.length === 0) return 0;

  const targetPath = folderPath
    ? isAbsoluteLike(folderPath)
      ? folderPath
      : `${libraryPath}\\${folderPath.replace(/\//g, "\\")}`
    : libraryPath;
  const normalizedTarget = normalizeAbsolutePath(targetPath);

  return documents.filter((doc) => {
    if (!doc.filePath) return false;
    const normalizedFilePath = normalizeAbsolutePath(doc.filePath);
    const lastSlash = normalizedFilePath.lastIndexOf("/");
    const docDir = lastSlash >= 0 ? normalizedFilePath.slice(0, lastSlash) : normalizedFilePath;
    return includeNested
      ? docDir === normalizedTarget || docDir.startsWith(`${normalizedTarget}/`)
      : docDir === normalizedTarget;
  }).length;
}

export interface FolderBookCountIndex {
  direct: Record<string, number>;
  nested: Record<string, number>;
}

export function buildFolderBookCountIndex(
  folderCounts: Record<string, number> = {},
  documents: DocumentRecord[] = [],
): FolderBookCountIndex {
  const direct: Record<string, number> = {};

  for (const [folderPath, count] of Object.entries(folderCounts)) {
    const normalizedPath = normalizeAbsolutePath(folderPath);
    if (normalizedPath) direct[normalizedPath] = (direct[normalizedPath] || 0) + count;
  }

  if (Object.keys(direct).length === 0) {
    for (const document of documents) {
      if (!document.filePath) continue;
      const normalizedFilePath = normalizeAbsolutePath(document.filePath);
      const lastSlash = normalizedFilePath.lastIndexOf("/");
      if (lastSlash < 0) continue;
      const folderPath = normalizedFilePath.slice(0, lastSlash);
      direct[folderPath] = (direct[folderPath] || 0) + 1;
    }
  }

  const nested: Record<string, number> = {};
  for (const [folderPath, count] of Object.entries(direct)) {
    let currentPath = folderPath;
    while (currentPath) {
      nested[currentPath] = (nested[currentPath] || 0) + count;
      const lastSlash = currentPath.lastIndexOf("/");
      if (lastSlash < 0) break;
      const parentPath = currentPath.slice(0, lastSlash);
      if (!parentPath || parentPath === currentPath || /^[a-z]:$/.test(parentPath)) break;
      currentPath = parentPath;
    }
  }

  return { direct, nested };
}

export function countBooksFromIndex(
  folderPath: string | null,
  libraryPath: string,
  index: FolderBookCountIndex,
  includeNested = true,
) {
  if (!libraryPath) return 0;
  const targetPath = folderPath
    ? isAbsoluteLike(folderPath)
      ? folderPath
      : `${libraryPath}\\${folderPath.replace(/\//g, "\\")}`
    : libraryPath;
  const normalizedTarget = normalizeAbsolutePath(targetPath);
  return (includeNested ? index.nested : index.direct)[normalizedTarget] || 0;
}

export function filterFolders(folders: FolderInfo[], searchTerm: string): FolderInfo[] {
  if (!searchTerm) return folders;
  const term = searchTerm.toLowerCase();

  return folders
    .map((folder) => {
      const matchingSubfolders = filterFolders(folder.subfolders, term);
      if (folder.name.toLowerCase().includes(term) || matchingSubfolders.length > 0) {
        return { ...folder, subfolders: matchingSubfolders };
      }
      return null;
    })
    .filter((folder): folder is FolderInfo => Boolean(folder));
}

export function flattenTree(
  folders: FolderInfo[],
  expandedPaths: Set<string>,
  depth = 0,
  sourceRootPaths = new Set<string>(),
): FlatFolderNode[] {
  const nodes: FlatFolderNode[] = [];

  for (const folder of visibleFolders(folders)) {
    const isExpanded = expandedPaths.has(folder.path);
    const isSourceRoot = sourceRootPaths.has(normalizeAbsolutePath(folder.fullPath));
    nodes.push({
      folder,
      depth,
      isExpanded,
      sourcePathLabel: isSourceRoot ? folder.fullPath : undefined,
    });

    if (isExpanded && folder.subfolders.length > 0) {
      nodes.push(...flattenTree(folder.subfolders, expandedPaths, depth + 1, sourceRootPaths));
    }
  }

  return nodes;
}

export function collectExpandablePaths(folders: FolderInfo[]) {
  const paths = new Set<string>();
  const visit = (items: FolderInfo[]) => {
    for (const folder of visibleFolders(items)) {
      if (folder.subfolders.length > 0) {
        paths.add(folder.path);
        visit(folder.subfolders);
      }
    }
  };
  visit(folders);
  return paths;
}

export function updateFolderChildren(
  folders: FolderInfo[],
  folderPath: string,
  children: FolderInfo[],
): FolderInfo[] {
  return folders.map((folder) => {
    if (folder.path === folderPath) {
      return {
        ...folder,
        subfolders: visibleFolders(children),
        hasChildren: children.length > 0,
        isLoaded: true,
      };
    }

    if (folder.subfolders.length === 0) return folder;
    return { ...folder, subfolders: updateFolderChildren(folder.subfolders, folderPath, children) };
  });
}

export function mergeFolderTrees(
  incoming: FolderInfo[],
  current: FolderInfo[],
): FolderInfo[] {
  if (current.length === 0) return incoming;

  const currentIndex = new Map(current.map((folder) => [folder.path, folder] as const));
  return incoming.map((folder) => {
    const local = currentIndex.get(folder.path);
    if (!local) return folder;

    // The query says nothing about this folder's children yet, but the local
    // tree has already lazily loaded them — preserve the loaded subfolders
    // instead of resetting to an unloaded node (chevron down with no children).
    const preserveLocalChildren = !folder.isLoaded
      && local.isLoaded
      && folder.subfolders.length === 0
      && local.subfolders.length > 0;

    if (preserveLocalChildren) {
      return {
        ...folder,
        subfolders: local.subfolders,
        hasChildren: local.hasChildren,
        isLoaded: local.isLoaded,
      };
    }

    return {
      ...folder,
      subfolders: mergeFolderTrees(folder.subfolders, local.subfolders),
    };
  });
}

export function withCreateRows(
  nodes: FlatFolderNode[],
  creatingFolderAt: string | null,
): FolderTreeListItem[] {
  const items: FolderTreeListItem[] = [];
  for (const node of nodes) {
    items.push({ kind: "folder", node });
    if (creatingFolderAt === node.folder.path) {
      items.push({ kind: "create", parentPath: node.folder.path, depth: node.depth + 1 });
    }
  }
  return items;
}

/** Removes folders (and their subtrees) by `path`, for optimistic deletes. */
export function removeFolderPaths(folders: FolderInfo[], paths: Set<string>): FolderInfo[] {
  if (paths.size === 0) return folders;
  return folders
    .filter((folder) => !paths.has(folder.path))
    .map((folder) => (
      folder.subfolders.length === 0
        ? folder
        : { ...folder, subfolders: removeFolderPaths(folder.subfolders, paths) }
    ));
}

/** Paths between `anchor` and `target` (inclusive) in visible order. */
export function folderRange(orderedPaths: string[], anchor: string, target: string): string[] {
  const start = orderedPaths.indexOf(anchor);
  const end = orderedPaths.indexOf(target);
  if (start < 0 || end < 0) return [target];
  const [from, to] = start <= end ? [start, end] : [end, start];
  return orderedPaths.slice(from, to + 1);
}
