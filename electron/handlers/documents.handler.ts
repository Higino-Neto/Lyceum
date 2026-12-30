/** Library documents: reading state, thumbnails, imports and device-sync file transfer. */
import path from "node:path";
import { placeLeftByEpubReader } from "../services/epub-progress";
import {
  addDocument,
  getAllDocuments,
  getDocumentByHash,
  getDocumentByPath,
  getLastDocument,
  updateLastOpened,
  updateReadingState,
} from "../local-database";
import { hashFile } from "../workers/processingClient";
import { filePathString, safePathSegment } from "../ipc/validation";
import { sendToMainWindow, showOpenDialogSafe } from "../app/main-window";
import fs from "fs";
import electron, { type IpcMain } from "electron";
import { existingLibraryFolder, saveBytesToLibrary, validateCbzFile } from "../services/library-files";
import { resolveThumbnailUrl } from "../services/thumbnails";
import { importableExtensions, importableType } from "../services/catalog-formats";
import { getUniqueFilePath, moveFileAcrossDevices } from "../services/file-service";
import { say } from "../main-text";

const { app } = electron;

const IMAGE_DATA_URL_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".avif": "image/avif",
};

const MAX_IMAGE_DATA_URL_BYTES = 25 * 1024 * 1024;

// Device sync: the renderer uploads/downloads through Supabase Storage; the main
// process only reads library files by hash and files received books.
const DEVICE_SYNC_MAX_BYTES = 500 * 1024 * 1024;
/** What the account takes: see migration 025. */
const DEVICE_SEND_MAX_BYTES = 50 * 1024 * 1024;
const DEVICE_SYNC_RECEIVABLE = new Set([".pdf", ".epub", ".cbz", ".mobi", ".azw", ".azw3", ".kfx"]);

const MAX_DROPPED_FILES = 2000;

/** The books among some files and folders. */
async function booksAmong(paths: string[]): Promise<string[]> {
  const found: string[] = [];
  for (const candidate of paths) {
    const stats = await fs.promises.stat(candidate).catch(() => null);
    if (stats?.isDirectory()) {
      const names = await fs.promises.readdir(candidate);
      found.push(...await booksAmong(names.filter((name) => !name.startsWith(".")).map((name) => path.join(candidate, name))));
    } else if (stats?.isFile() && importableType(candidate)) {
      found.push(candidate);
    }
  }
  return found;
}

/** Puts books in a folder of the library, where the watcher takes them in. */
async function importFiles(paths: string[], targetFolder: string | null, action: "move" | "copy") {
  try {
    const targetDir = existingLibraryFolder(targetFolder);
    if (!targetDir) {
      return { success: false, errors: [say("The destination folder does not exist", "Pasta de destino não existe")] };
    }

    const imported: string[] = [];
    const errors: string[] = [];
    for (const filePath of await booksAmong(paths)) {
      // One of the library's own, dragged out and back.
      if (getDocumentByPath(filePath)?.isSynced === 1) continue;
      try {
        const destPath = getUniqueFilePath(targetDir, path.basename(filePath));
        if (importableType(filePath) === "cbz") await validateCbzFile(filePath);
        if (action === "move") moveFileAcrossDevices(filePath, destPath);
        else await fs.promises.copyFile(filePath, destPath);
        imported.push(path.basename(destPath));
      } catch (error) {
        errors.push(`${path.basename(filePath)}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return { success: true, imported, errors };
  } catch (error) {
    return { success: false, errors: [error instanceof Error ? error.message : say("Invalid path", "Caminho inválido")] };
  }
}

/**
 * The EPUB reader counts sections, while a book opened as pages has as many as
 * the printed one: its progress is kept in the pages the library knows.
 */
function pageFromEpubReader(fileHash: string, annotations: unknown): number | null {
  const place = typeof annotations === "string" ? placeLeftByEpubReader(annotations) : null;
  if (place?.percentage === undefined) return null;
  return Math.max(1, Math.round(place.percentage * (getDocumentByHash(fileHash)?.numPages || 1)));
}

export function registerDocumentHandlers(ipcMain: IpcMain): void {
  ipcMain.handle("add-document", async (_, data) => {
    const { fileHash } = await hashFile(data.filePath);

    const existing = getDocumentByHash(fileHash);
    if (existing) return existing;

    return addDocument(data.title, data.filePath, fileHash, undefined, 1, "pdf");
  });

  ipcMain.handle("get-documents", () => {
    return getAllDocuments();
  });

  ipcMain.handle("reading:save", (_, payload) => {
    const { fileHash, state } = payload ?? {};
    if (!fileHash || !state) return;

    const safeState = {
      currentPage: pageFromEpubReader(fileHash, state.annotations) ?? state.currentPage ?? 1,
      currentZoom: state.currentZoom ?? 1,
      currentScroll: state.currentScroll ?? 0,
      annotations: state.annotations ?? "[]",
    };

    updateReadingState(fileHash, safeState);
    updateLastOpened(fileHash);
    sendToMainWindow("library:updated");
  });

  ipcMain.handle("reading:get", (_, fileHash) => {
    return getDocumentByHash(fileHash);
  });

  ipcMain.handle("temp:get-pdf-file", async (_, fileBuffer: unknown, rawHash: unknown) => {
    try {
      if (!(fileBuffer instanceof ArrayBuffer) && !ArrayBuffer.isView(fileBuffer)) return null;
      // The hash becomes a file name: keep it to one safe segment inside temp.
      const tempFilePath = path.join(app.getPath("temp"), `${safePathSegment(rawHash, "fileHash")}.pdf`);
      await fs.promises.writeFile(
        tempFilePath,
        fileBuffer instanceof ArrayBuffer ? Buffer.from(fileBuffer) : Buffer.from(fileBuffer.buffer, fileBuffer.byteOffset, fileBuffer.byteLength),
      );
      return tempFilePath;
    } catch (error) {
      console.error("[temp:get-pdf-file] Error:", error);
      return null;
    }
  });

  ipcMain.handle("read-image-data-url", async (_, rawPath: unknown) => {
    try {
      // Only images: this handler must not be a way to read arbitrary files.
      const filePath = filePathString(rawPath, "filePath");
      const mimeType = IMAGE_DATA_URL_TYPES[path.extname(filePath).toLowerCase()];
      if (!mimeType) return { success: false, error: "Unsupported image type" };
      const stats = await fs.promises.stat(filePath);
      if (!stats.isFile() || stats.size > MAX_IMAGE_DATA_URL_BYTES) return { success: false, error: "Invalid image file" };
      const buffer = await fs.promises.readFile(filePath);
      if (!buffer || buffer.length === 0) return { success: false, error: "Empty file" };
      return { success: true, data: `data:${mimeType};base64,${buffer.toString("base64")}` };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle("dialog:import-pdf", async (_, targetFolder: string | null, action: "move" | "copy" = "copy") => {
    const result = await showOpenDialogSafe({
      properties: ["openFile", "multiSelections"],
      filters: [{ name: say("Books", "Livros"), extensions: importableExtensions() }],
    });

    if (result.canceled || result.filePaths.length === 0) {
      return { success: false, canceled: true };
    }
    return importFiles(result.filePaths, targetFolder, action);
  });

  /** Files dropped on the library: copied, so what was dropped stays where it was. */
  ipcMain.handle("library:import-files", (_, rawPaths: unknown, targetFolder: string | null) => {
    if (!Array.isArray(rawPaths) || rawPaths.length === 0 || rawPaths.length > MAX_DROPPED_FILES) {
      return { success: false, errors: ["INVALID_FILES"] };
    }
    return importFiles(rawPaths.map((rawPath) => filePathString(rawPath, "filePath")), targetFolder, "copy");
  });

  ipcMain.handle("app:get-last-document", () => {
    return getLastDocument();
  });

  ipcMain.handle("thumbnail:get", async (_, thumbnailPath: string) => {
    try {
      return resolveThumbnailUrl(thumbnailPath);
    } catch (error) {
      console.error("[thumbnail:get] Error:", error);
      return null;
    }
  });

  ipcMain.handle("thumbnail:get-many", async (_, thumbnailPaths: string[]) => {
    const result: Record<string, string | null> = {};

    try {
      const uniquePaths = Array.from(new Set(thumbnailPaths)).slice(0, 96);

      for (const thumbnailPath of uniquePaths) {
        result[thumbnailPath] = resolveThumbnailUrl(thumbnailPath);
      }
    } catch (error) {
      console.error("[thumbnail:get-many] Error:", error);
    }

    return result;
  });

  ipcMain.handle("device-sync:read-book", async (_, rawFileHash: unknown) => {
    if (typeof rawFileHash !== "string" || !/^[a-f0-9]{16,128}$/i.test(rawFileHash)) {
      return { success: false as const, error: "INVALID_HASH" };
    }
    const document = getDocumentByHash(rawFileHash);
    if (!document?.filePath || !fs.existsSync(document.filePath)) {
      return { success: false as const, error: "FILE_NOT_FOUND" };
    }
    const stats = fs.statSync(document.filePath);
    if (stats.size > DEVICE_SEND_MAX_BYTES) return { success: false as const, error: "FILE_TOO_LARGE" };
    return {
      success: true as const,
      fileName: path.basename(document.filePath),
      bytes: new Uint8Array(await fs.promises.readFile(document.filePath)),
    };
  });

  /** A book moved to another device of the account, once that device has it. */
  ipcMain.handle("device-sync:trash-book", async (_, rawFileHash: unknown) => {
    if (typeof rawFileHash !== "string" || !/^[a-f0-9]{16,128}$/i.test(rawFileHash)) return false;
    const filePath = getDocumentByHash(rawFileHash)?.filePath;
    if (!filePath || !fs.existsSync(filePath)) return false;
    return electron.shell.trashItem(filePath).then(() => true, () => false);
  });

  ipcMain.handle("device-sync:save-book", async (_, rawFileName: unknown, rawBytes: unknown) => {
    if (typeof rawFileName !== "string" || !(rawBytes instanceof Uint8Array)) {
      return { success: false as const, error: "INVALID_INPUT" };
    }
    if (rawBytes.byteLength === 0 || rawBytes.byteLength > DEVICE_SYNC_MAX_BYTES) {
      return { success: false as const, error: "FILE_TOO_LARGE" };
    }
    return saveBytesToLibrary(rawFileName, rawBytes, DEVICE_SYNC_RECEIVABLE);
  });
}
