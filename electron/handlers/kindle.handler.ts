import fs from "node:fs";
import path from "node:path";
import electron, { type IpcMain } from "electron";
import { getDocumentByHash } from "../local-database";
import { estimateConvertedSizeInWorker } from "../workers/processingClient";
import type { LyceumConversionOptions } from "../../src/lib/lyceum/schema/types";
import { toKindleSendError, type KindleEmailSaveInput } from "../services/kindle-email";
import { focusMainWindow, sendToMainWindow } from "../app/main-window";
import { AMAZON_PERSONAL_DOCUMENTS_URL } from "../../src/features/kindle/kindleSendPlan";
import {
  type KindleEmailSendOptions,
  cancelKindleSend,
  listKindleSendDevices,
  normalizeKindleSendOptions,
  sendBooksByEmail,
  sendBooksToKindle,
  sendOneBookToKindle,
} from "../services/kindle-send";
import {
  type KindleSendBookInput,
  type KindleSendOptions,
  type KindleSendProgress,
} from "../services/kindle-send-types";
import { announceUsbChange } from "../services/usb-devices";
import { runTrackedConversion } from "../services/conversion-service";
import { getKindleEmailService } from "../app/google-services";

export function registerKindleHandlers(ipcMain: IpcMain): void {
  // Size the book will have on the Kindle, from a few really converted images.
  ipcMain.handle("kindle:estimate-size", async (_event, fileHash: string, conversionOptions?: LyceumConversionOptions) => {
    const book = getDocumentByHash(fileHash);
    if (!book?.filePath || !fs.existsSync(book.filePath)) return null;
    const sourceFormat = path.extname(book.filePath).slice(1).toLowerCase();
    return estimateConvertedSizeInWorker({ filePath: book.filePath, sourceFormat, conversionOptions }).catch(() => null);
  });

  ipcMain.handle("kindle:list-devices", async () => {
    return listKindleSendDevices();
  });

  ipcMain.handle("kindle:send-books", async (_, options: KindleSendOptions) => {
    return sendBooksToKindle(normalizeKindleSendOptions(options));
  });

  /**
   * Sends one book from the conversion queue: progress goes to the same
   * "conversion:progress" channel (by jobId) and "conversion:cancel" stops it.
   */
  ipcMain.handle("kindle:send-book", async (_, input: KindleSendOptions & { book: KindleSendBookInput; jobId?: string }) => {
    const options = normalizeKindleSendOptions({ ...input, books: input?.book ? [input.book] : [] });
    const book = options.books[0];
    if (!book) return { success: false, error: "unknown", errorCode: "unknown" };
    const devices = await listKindleSendDevices();
    const device = options.deviceId ? devices.find((candidate) => candidate.id === options.deviceId) : devices[0];
    if (!device) return { success: false, error: "no-device", errorCode: "no-device" };
    const onProgress: KindleSendProgress | undefined = input.jobId
      ? (progress, stage) => sendToMainWindow("conversion:progress", { jobId: input.jobId, progress, message: `kindle-stage:${stage}` })
      : undefined;
    return runTrackedConversion(input.jobId, async (signal) => {
      const result = await sendOneBookToKindle(book, device, options, onProgress, signal);
      announceUsbChange();
      return { ...result, deviceName: device.name };
    });
  });

  ipcMain.handle("kindle-email:connect-google", async () => {
    try {
      return { success: true, config: await getKindleEmailService().connectGoogle() };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : "Falha no login com Google" };
    } finally {
      // Bring Lyceum back to the front after the browser round-trip.
      focusMainWindow();
    }
  });

  ipcMain.handle("kindle-email:cancel-google", () => {
    getKindleEmailService().cancelGoogleSignIn();
    return true;
  });

  ipcMain.handle("kindle-email:disconnect-google", async () => {
    return getKindleEmailService().disconnectGoogle();
  });

  ipcMain.handle("kindle-email:get-config", () => getKindleEmailService().getPublicConfig());

  ipcMain.handle("kindle-email:save-config", (_, input: KindleEmailSaveInput) => {
    try {
      return { success: true, config: getKindleEmailService().save(input || {}) };
    } catch (error) {
      const failure = toKindleSendError(error);
      return { success: false, error: failure.detail || failure.code, errorCode: failure.code };
    }
  });

  ipcMain.handle("kindle-email:verify", async () => {
    try {
      await getKindleEmailService().verify();
      return { success: true };
    } catch (error) {
      const failure = toKindleSendError(error);
      return { success: false, error: failure.detail || failure.code, errorCode: failure.code, errorParams: failure.params };
    }
  });

  ipcMain.handle("kindle-email:send-books", (_, options: KindleEmailSendOptions) =>
    sendBooksByEmail(getKindleEmailService(), options));

  ipcMain.handle("kindle:open-amazon-settings", async () => {
    await electron.shell.openExternal(AMAZON_PERSONAL_DOCUMENTS_URL);
    return true;
  });

  ipcMain.handle("kindle:cancel-send", () => {
    cancelKindleSend();
    return true;
  });
}
