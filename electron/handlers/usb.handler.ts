import { isReaderSupportedPath, ReaderOpenError } from "../services/reader-format-service";
import { ensureLinuxMtpEreadersMounted } from "../services/linux-mtp";
import { filePathString } from "../ipc/validation";
import { sendToMainWindow } from "../app/main-window";
import type { IpcMain } from "electron";
import {
  type UsbBookListQuery,
  copyWindowsMtpBookToTemp,
  listUsbBooks,
  refreshUsbDeviceSignature,
  scanUsbDevices,
} from "../services/usb-devices";
import { openReadableFile } from "../services/library-files";

export function registerUsbHandlers(ipcMain: IpcMain): void {
  ipcMain.handle("usb:get-devices", async () => {
    await ensureLinuxMtpEreadersMounted();
    return scanUsbDevices();
  });

  ipcMain.handle("usb:list-books", (_, query: UsbBookListQuery) => {
    return listUsbBooks(query);
  });

  ipcMain.handle("usb:scan-books", async () => {
    await refreshUsbDeviceSignature();
    sendToMainWindow("usb:devices-updated");
    return listUsbBooks();
  });

  ipcMain.handle("usb:open-book", async (_, rawPath: unknown) => {
    try {
      const filePath = filePathString(rawPath, "filePath");
      const localPath = filePath.startsWith("::")
        ? await copyWindowsMtpBookToTemp(filePath)
        : filePath;

      if (!localPath) {
        return { success: false, error: "Não foi possível acessar o arquivo no dispositivo" };
      }

      if (!isReaderSupportedPath(localPath)) {
        return { success: false, error: "Invalid file type" };
      }

      const document = await openReadableFile(localPath);
      if (!document) {
        return { success: false, error: "Não foi possível abrir o livro" };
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
