export interface FoundFolder {
  path: string;
  name: string;
  /** Books in the folder and everything below it. */
  total: number;
  /** Where the folder is, without the storage root and Android's internal folders. */
  trail: string;
}

/** Folders between the storage and the real one that say nothing to the reader. */
const NOISE = new Set(["android", "media"]);

export function normalizeSearch(value: string) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

function storageRoot(path: string) {
  return /^\/storage\/(?:emulated\/\d+|[^/]+)/.exec(path)?.[0] ?? "";
}

/** Turns the folders that hold books into rows, counting the books below each one. */
export function describeFolders(folders: Array<{ path: string; name: string; count: number }>): FoundFolder[] {
  return folders.map((folder) => {
    const parts = folder.path.slice(storageRoot(folder.path).length).split("/").filter(Boolean).slice(0, -1);
    return {
      path: folder.path,
      name: folder.name,
      total: folders.reduce((sum, other) => sum + (other.path === folder.path || other.path.startsWith(`${folder.path}/`) ? other.count : 0), 0),
      trail: parts.filter((part) => !NOISE.has(part.toLowerCase()) && !/^(com|org|net)\./i.test(part)).join(" › "),
    };
  });
}

/** Folders whose path has every word of the query, the fullest first. */
export function rankFolders(folders: FoundFolder[], query: string) {
  const words = query.split(/\s+/).filter(Boolean);
  return folders
    .filter((folder) => {
      const path = normalizeSearch(folder.path);
      return words.every((word) => path.includes(word));
    })
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}
