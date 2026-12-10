import { makeMobileId } from "../storage";
import type { MobileBook, MobileFileType } from "../types";
import { copyNative, LyceumFiles, supportsNativeFiles, webUrlFor } from "../platform/nativeFiles";
import { inferFileTypeFromName, readableTitle } from "./bookIntake";

/**
 * Adds one file to the library without moving its bytes through JavaScript:
 * the native side streams it into app storage (or, for books read in place,
 * only hashes it) and returns the SHA-256 used to detect duplicates.
 */
export interface ImportSource {
  /** content:// URI, file:// URI or absolute path. */
  uri: string;
  name: string;
  size?: number;
  mimeType?: string;
  modifiedAt?: number;
}

export type ImportOutcome =
  | { status: "imported"; book: MobileBook }
  | { status: "duplicate"; existing: MobileBook };

export class UnsupportedBookError extends Error {
  constructor(readonly fileName: string) {
    super("UNSUPPORTED_FORMAT");
  }
}

function extensionOf(name: string, type: MobileFileType) {
  return name.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase() ?? type;
}

export function newBookRecord(input: { id: string; name: string; type: MobileFileType; size?: number; hash?: string; storagePath?: string; sourceUri?: string; modifiedAt?: number; folderId?: string; sourceFolderId?: string; sourceRelativePath?: string }): MobileBook {
  return {
    id: input.id,
    title: readableTitle(input.name),
    fileName: input.name,
    fileType: input.type,
    fileSize: input.size,
    contentHash: input.hash,
    storagePath: input.storagePath,
    sourceUri: input.sourceUri,
    sourceModifiedAt: input.modifiedAt,
    folderId: input.folderId,
    sourceFolderId: input.sourceFolderId,
    sourceRelativePath: input.sourceRelativePath,
    importedAt: new Date().toISOString(),
    readingStatus: "want",
    currentPage: 1,
    totalPages: 1,
    progressPercent: 0,
    category: "Geral",
    isFavorite: false,
    rating: 0,
    notes: "",
  };
}

async function blobToBase64(blob: Blob) {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  return dataUrl.slice(dataUrl.indexOf(",") + 1);
}

export async function importBookNative(
  source: ImportSource,
  { existing, folderId, byReference = false, sourceFolderId, sourceRelativePath, signal, onProgress }: {
    existing: MobileBook[];
    folderId?: string;
    /** Read in place (shared storage path), no copy. */
    byReference?: boolean;
    sourceFolderId?: string;
    sourceRelativePath?: string;
    signal?: AbortSignal;
    onProgress?: (fraction: number) => void;
  },
): Promise<ImportOutcome> {
  if (!supportsNativeFiles()) throw new Error("NATIVE_FILES_UNAVAILABLE");
  const detected = inferFileTypeFromName(source.name, source.mimeType);
  if (!detected) throw new UnsupportedBookError(source.name);
  const id = makeMobileId("book");
  const type: MobileFileType = detected === "docx" ? "epub" : detected;

  if (byReference && detected !== "docx") {
    const { sha256, size } = await LyceumFiles.hash({ source: source.uri });
    const duplicate = existing.find((book) => book.contentHash === sha256);
    if (duplicate) return { status: "duplicate", existing: duplicate };
    return { status: "imported", book: newBookRecord({ id, name: source.name, type, size, hash: sha256, sourceUri: source.uri, modifiedAt: source.modifiedAt, folderId, sourceFolderId, sourceRelativePath }) };
  }

  const relative = `lyceum-books/root/${id}.${extensionOf(source.name, detected === "docx" ? "epub" : type)}`;
  const copied = await copyNative(source.uri, detected === "docx" ? `${relative}.docx` : relative, {
    size: source.size,
    signal,
    onProgress: (loaded, total) => onProgress?.(total > 0 ? loaded / total : 0),
  });
  const duplicate = existing.find((book) => book.contentHash === copied.sha256);
  if (duplicate) {
    await LyceumFiles.remove({ path: copied.path }).catch(() => undefined);
    return { status: "duplicate", existing: duplicate };
  }

  let fileName = source.name;
  let size = copied.size;
  if (detected === "docx") {
    // Word documents are converted to EPUB once, on the device.
    const { docxFileToEpub } = await import("../docxToEpub");
    const blob = await (await fetch(webUrlFor(copied.path))).blob();
    const epub = await docxFileToEpub(new File([blob], source.name, { type: blob.type }));
    const written = await LyceumFiles.writeBase64({ path: relative, data: await blobToBase64(epub) });
    await LyceumFiles.remove({ path: copied.path }).catch(() => undefined);
    fileName = epub.name;
    size = written.size;
  }
  return {
    status: "imported",
    book: newBookRecord({ id, name: fileName, type, size, hash: copied.sha256, storagePath: relative, folderId, sourceFolderId, sourceRelativePath, modifiedAt: source.modifiedAt }),
  };
}

/** Deletes the files Lyceum owns for a book (never the original in a source folder). */
export async function deleteOwnedBookFiles(book: MobileBook) {
  if (!supportsNativeFiles()) return;
  for (const path of [book.storagePath, book.thumbnailPath]) {
    if (path) await LyceumFiles.remove({ path }).catch(() => undefined);
  }
}
