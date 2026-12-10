import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { translate } from "../i18n";
import type { MobileBook } from "./types";

const BOOKS_DIR = "lyceum-books";

function safePathPart(value: string) {
  return value.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "book";
}

function extensionFor(book: Pick<MobileBook, "fileName" | "fileType">) {
  const match = book.fileName.match(/\.([a-z0-9]+)$/i);
  if (match?.[1]) return match[1].toLowerCase();
  return book.fileType;
}

function folderPart(folderId?: string) {
  return folderId ? safePathPart(folderId) : "root";
}

function storagePathFor(book: Pick<MobileBook, "id" | "fileName" | "fileType" | "folderId">, folderId = book.folderId) {
  return `${BOOKS_DIR}/${folderPart(folderId)}/${safePathPart(book.id)}.${extensionFor(book)}`;
}

function mimeFor(book: Pick<MobileBook, "fileType" | "mimeType">) {
  if (book.mimeType) return book.mimeType;
  if (book.fileType === "pdf") return "application/pdf";
  if (book.fileType === "epub") return "application/epub+zip";
  if (book.fileType === "txt") return "text/plain";
  return "application/octet-stream";
}

function splitDataUrl(dataUrl: string) {
  const match = dataUrl.match(/^data:([^;,]+)?(?:;[^,]*)?,(.*)$/);
  return {
    mimeType: match?.[1] || "application/octet-stream",
    data: match?.[2] || "",
  };
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error(translate("mobile:errors.savedFileReadFailed")));
    reader.readAsDataURL(blob);
  });
}

export async function writeMobileBookFile(book: MobileBook, dataUrl: string, folderId = book.folderId) {
  const { data } = splitDataUrl(dataUrl);
  if (!data) throw new Error(translate("mobile:errors.importedFileEmpty"));
  const path = storagePathFor(book, folderId);

  await Filesystem.mkdir({
    path: `${BOOKS_DIR}/${folderPart(folderId)}`,
    directory: Directory.Data,
    recursive: true,
  }).catch(() => undefined);

  await Filesystem.writeFile({
    path,
    directory: Directory.Data,
    data,
  });

  return path;
}

export async function moveMobileBookFile(book: MobileBook, folderId?: string) {
  if (!book.storagePath) return undefined;
  const nextPath = storagePathFor(book, folderId);
  if (nextPath === book.storagePath) return nextPath;

  await Filesystem.mkdir({
    path: `${BOOKS_DIR}/${folderPart(folderId)}`,
    directory: Directory.Data,
    recursive: true,
  }).catch(() => undefined);

  await Filesystem.rename({
    from: book.storagePath,
    to: nextPath,
    directory: Directory.Data,
    toDirectory: Directory.Data,
  });
  return nextPath;
}

export async function deleteMobileBookFile(book?: MobileBook | null) {
  if (!book?.storagePath) return;
  await Filesystem.deleteFile({
    path: book.storagePath,
    directory: Directory.Data,
  }).catch(() => undefined);
}

export async function resolveMobileBookDataUrl(book?: MobileBook | null) {
  if (!book) return undefined;
  if (book.dataUrl) return book.dataUrl;
  if (!book.storagePath) return undefined;

  const result = await Filesystem.readFile({
    path: book.storagePath,
    directory: Directory.Data,
  });
  if (result.data instanceof Blob) {
    return blobToDataUrl(result.data);
  }

  const data = typeof result.data === "string" ? result.data : "";
  if (!data) return undefined;

  return `data:${mimeFor(book)};base64,${data}`;
}

/**
 * A URL the WebView can fetch for the book file. On Android this is the local
 * file server (`Capacitor.convertFileSrc`), so readers stream the file with a
 * native fetch instead of pushing base64 through the plugin bridge.
 */
export async function resolveMobileBookUrl(book?: MobileBook | null): Promise<string | undefined> {
  if (!book) return undefined;
  if (book.dataUrl) return book.dataUrl;
  if (!book.storagePath && book.sourceUri && Capacitor.isNativePlatform()) {
    const { webUrlFor } = await import("./platform/nativeFiles");
    return webUrlFor(book.sourceUri);
  }
  if (!book.storagePath) return undefined;
  if (Capacitor.isNativePlatform()) {
    try {
      const { uri } = await Filesystem.getUri({ path: book.storagePath, directory: Directory.Data });
      return Capacitor.convertFileSrc(uri);
    } catch {
      /* fall back to the bridge below */
    }
  }
  return resolveMobileBookDataUrl(book);
}

/** The book file as bytes (local URL first, base64 bridge only as a fallback). */
export async function loadMobileBookBytes(book: MobileBook): Promise<Uint8Array> {
  const url = await resolveMobileBookUrl(book);
  if (!url) throw new Error("FILE_NOT_FOUND");
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP_${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  } catch (error) {
    if (url.startsWith("data:")) throw error;
    const dataUrl = await resolveMobileBookDataUrl(book);
    if (!dataUrl) throw new Error("FILE_NOT_FOUND");
    return new Uint8Array(await (await fetch(dataUrl)).arrayBuffer());
  }
}

export function getStoredBookPatch(book: MobileBook, file: File, dataUrl: string, storagePath?: string): Partial<MobileBook> {
  const { mimeType } = splitDataUrl(dataUrl);
  return {
    fileName: file.name,
    fileType: book.fileType,
    mimeType: file.type || mimeType,
    fileSize: file.size,
    storagePath,
    dataUrl: storagePath ? undefined : dataUrl,
    updatedAt: new Date().toISOString(),
  };
}
