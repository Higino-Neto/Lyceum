/** Library files the main process opens, imports or writes: reader registration, CBZ checks, lookups by content hash. */
import { registerPdfSource } from "./pdfSourceRegistry";
import { registerEpubSource } from "./epubStreamSource";
import path from "node:path";
import { getDocumentByHash, getSourceFolders } from "../local-database";
import { openReadableFile as openReadableDocument } from "./document-service";
import { hashFile, inspectBookFile } from "../workers/processingClient";
import crypto from "crypto";
import fs from "fs";
import { importableType } from "./catalog-formats";
import { LIBRARY_PATH, getUniqueFilePath, isPathWithin, resolveLibraryRelativePath } from "./file-service";

/** A folder of the library, or one linked to it, by the path the folder tree gives it; null when there is none. */
export function existingLibraryFolder(folder: string | null): string | null {
  const found = folder && path.isAbsolute(folder)
    ? getSourceFolders().some((source) => isPathWithin(source.path, folder)) && folder
    : resolveLibraryRelativePath(folder);
  return found && fs.existsSync(found) ? found : null;
}

async function inspectOnWorker(filePath: string, fileType: "pdf" | "epub" | "cbz") {
  try {
    return await inspectBookFile({ filePath, fileType, includeMetadata: true });
  } catch (error) {
    console.warn(`[Main] Worker inspection failed for ${path.basename(filePath)}; using fallback:`, error);
    return null;
  }
}

export async function validateCbzFile(filePath: string) {
  const inspected = await inspectOnWorker(filePath, "cbz");
  if (inspected) return { pageCount: inspected.numPages || 1 };
  const { validateCbzFile: validateOnMainThread } = await import("./document-processing");
  return validateOnMainThread(filePath);
}

export async function openReadableFile(filePath: string, options?: { readBuffer?: boolean }) {
  const document = await openReadableDocument(filePath, options);
  if (document?.fileType === "pdf") registerPdfSource(document.fileHash, document.readerPath);
  if (document?.fileType === "epub") registerEpubSource(document.fileHash, document.readerPath);
  return document;
}

function listReaderBookFiles(dir: string): string[] {
  const results: string[] = [];
  if (!fs.existsSync(dir)) return results;

  const list = fs.readdirSync(dir, { withFileTypes: true });

  for (const file of list) {
    const fullPath = path.join(dir, file.name);

    if (file.isDirectory()) {
      results.push(...listReaderBookFiles(fullPath));
    } else if (file.isFile()) {
      if (importableType(file.name) && !file.name.toLowerCase().includes(".tmp")) {
        results.push(fullPath);
      }
    }
  }

  return results;
}

export async function findFileByHash(fileHash: string, searchPaths: string[]): Promise<string | null> {
  for (const searchPath of searchPaths) {
    if (!fs.existsSync(searchPath)) continue;
    
    const files = listReaderBookFiles(searchPath);
    for (const filePath of files) {
      try {
        const { fileHash: hash } = await hashFile(filePath);
        if (hash === fileHash) {
          return filePath;
        }
      } catch {
        continue;
      }
    }
  }
  return null;
}

/**
 * Writes received bytes into the library folder (deduplicated by content
 * hash); the library watcher then imports the file like any other.
 */
export async function saveBytesToLibrary(rawFileName: string, bytes: Uint8Array, allowedExtensions: Set<string>, folder: string | null = null) {
  const fileName = Array.from(path.basename(rawFileName), (char) => (char.charCodeAt(0) < 32 || '<>:"|?*'.includes(char) ? "_" : char))
    .join("")
    .trim() || "book";
  if (!allowedExtensions.has(path.extname(fileName).toLowerCase())) {
    return { success: false as const, error: "UNSUPPORTED_FORMAT" };
  }
  const fileHash = crypto.createHash("sha256").update(bytes).digest("hex");
  const existing = getDocumentByHash(fileHash);
  if (existing) return { success: true as const, duplicate: true, title: existing.title, filePath: existing.filePath };
  // The folder it was asked for may be gone by the time it arrives.
  const libraryPath = (folder && existingLibraryFolder(folder)) || LIBRARY_PATH();
  fs.mkdirSync(libraryPath, { recursive: true });
  const destination = getUniqueFilePath(libraryPath, fileName);
  // Whole or not at all: the folder watcher never sees half a book.
  const partial = path.join(libraryPath, `.${path.basename(destination)}.part`);
  try {
    await fs.promises.writeFile(partial, bytes);
    await fs.promises.rename(partial, destination);
  } finally {
    await fs.promises.rm(partial, { force: true });
  }
  return { success: true as const, duplicate: false, fileName: path.basename(destination), filePath: destination };
}
