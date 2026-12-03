/** Library documents: reading state, thumbnails, imports and device-sync file transfer. */
import path from "node:path";
import {
  addDocument,
  getAllDocuments,
  getDocumentByHash,
  getLastDocument,
  updateLastOpened,
  updateReadingState,
} from "../local-database";
import { hashFile } from "../workers/processingClient";
import { filePathString, safePathSegment } from "../ipc/validation";
import { sendToMainWindow, showOpenDialogSafe } from "../app/main-window";
import fs from "fs";
import electron, { type IpcMain } from "electron";
import { saveBytesToLibrary, validateCbzFile } from "../services/library-files";
import { resolveThumbnailUrl } from "../services/thumbnails";
import { getUniqueFilePath, moveFileAcrossDevices, resolveLibraryRelativePath } from "../services/file-service";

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
const DEVICE_SYNC_RECEIVABLE = new Set([".pdf", ".epub", ".cbz", ".mobi", ".azw", ".azw3", ".kfx"]);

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
      currentPage: state.currentPage ?? 1,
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
      filters: [{ name: "Livros", extensions: ["pdf", "epub", "cbz"] }],
    });

    if (result.canceled || result.filePaths.length === 0) {
      return { success: false, canceled: true };
    }

    try {
      const targetDir = resolveLibraryRelativePath(targetFolder);

      if (!fs.existsSync(targetDir)) {
        return { success: false, errors: ["Pasta de destino não existe"] };
      }

      const imported: string[] = [];
      const errors: string[] = [];

      for (const filePath of result.filePaths) {
        try {
          const fileName = path.basename(filePath);
          const destPath = getUniqueFilePath(targetDir, fileName);
          if (filePath.toLowerCase().endsWith(".cbz")) {
            await validateCbzFile(filePath);
          }

          if (action === "move") {
            moveFileAcrossDevices(filePath, destPath);
          } else {
            fs.copyFileSync(filePath, destPath);
          }
          imported.push(path.basename(destPath));
        } catch (err) {
          const error = err as Error & { code?: string };
          errors.push(`${path.basename(filePath)}: ${error.message}`);
        }
      }

      const actionWord = action === "move" ? "movido(s)" : "copiado(s)";
      return { 
        success: true, 
        imported, 
        errors,
        message: imported.length > 0 
          ? `${imported.length} livro(s) ${actionWord}` 
          : "Nenhum livro importado"
      };
    } catch (error) {
      return { success: false, errors: [error instanceof Error ? error.message : "Caminho inválido"] };
    }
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
    if (stats.size > DEVICE_SYNC_MAX_BYTES) return { success: false as const, error: "FILE_TOO_LARGE" };
    return {
      success: true as const,
      fileName: path.basename(document.filePath),
      bytes: new Uint8Array(await fs.promises.readFile(document.filePath)),
    };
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
