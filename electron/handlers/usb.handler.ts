import { isReaderSupportedPath, ReaderOpenError } from "../services/reader-format-service";
import { forgetDevice, renameDevice } from "../services/known-devices";
import { bringBooksFromDevice } from "../services/usb-transfer";
import { filePathString } from "../ipc/validation";
import os from "node:os";
import electron, { type IpcMain } from "electron";
import {
  type UsbBookListQuery,
  announceDevices,
  announceUsbChange,
  copyWindowsMtpBookToTemp,
  getUsbBook,
  listDevices,
  listUsbBooks,
  refreshUsbDeviceSignature,
} from "../services/usb-devices";
import { deviceExtensions } from "../services/catalog-formats";
import { openReadableFile } from "../services/library-files";
import { say } from "../main-text";

const { app } = electron;

export function registerUsbHandlers(ipcMain: IpcMain): void {
  ipcMain.handle("devices:list", () => listDevices());

  /** How this computer is called in the other devices of the account. */
  ipcMain.handle("devices:this", () => ({
    name: app.isPackaged ? os.hostname() || "Lyceum" : "Lyceum Dev",
    platform: process.platform,
    version: app.getVersion(),
    accepts: deviceExtensions(),
  }));

  ipcMain.handle("devices:rename", (_, id: unknown, name: unknown) => {
    const renamed = typeof id === "string" && typeof name === "string" && renameDevice(id, name);
    if (renamed) announceDevices();
    return renamed;
  });

  ipcMain.handle("devices:forget", (_, id: unknown) => {
    const done = typeof id === "string" && forgetDevice(id);
    if (done) announceUsbChange();
    return done;
  });

  ipcMain.handle("usb:list-books", (_, query: UsbBookListQuery) => {
    return listUsbBooks(query);
  });

  ipcMain.handle("usb:get-book", (_, fileHash: unknown) => (typeof fileHash === "string" ? getUsbBook(fileHash) ?? null : null));

  ipcMain.handle("usb:scan-books", async () => {
    await refreshUsbDeviceSignature();
    announceUsbChange();
    return listUsbBooks();
  });

  ipcMain.handle("usb:bring-books", (_, fileHashes: unknown, targetFolder: unknown, action: unknown) => {
    const hashes = Array.isArray(fileHashes) ? fileHashes.filter((hash): hash is string => typeof hash === "string") : [];
    return bringBooksFromDevice(hashes, typeof targetFolder === "string" ? targetFolder : null, action === "move" ? "move" : "copy");
  });

  ipcMain.handle("usb:open-book", async (_, rawPath: unknown) => {
    try {
      const filePath = filePathString(rawPath, "filePath");
      const localPath = filePath.startsWith("::")
        ? await copyWindowsMtpBookToTemp(filePath)
        : filePath;

      if (!localPath) {
        return { success: false, error: say("The file on the device could not be read", "Não foi possível acessar o arquivo no dispositivo") };
      }

      if (!isReaderSupportedPath(localPath)) {
        return { success: false, error: "Invalid file type" };
      }

      const document = await openReadableFile(localPath);
      if (!document) {
        return { success: false, error: say("The book could not be opened", "Não foi possível abrir o livro") };
      }

      return document.fileType === "pdf"
        ? { success: true, ...document, fileBuffer: undefined }
        : { success: true, ...document };
    } catch (error) {
      console.error("[usb:open-book] Error:", error);
      if (error instanceof ReaderOpenError) {
        return { success: false, error: error.message, readerErrorCode: error.code };
      }
      return { success: false, error: String(error) };
    }
  });
}
