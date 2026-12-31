/**
 * Sending books to a Kindle (or another e-reader): over USB/MTP, converting
 * to AZW3 with real page numbers when needed, or by Send-to-Kindle e-mail.
 */
import path from "node:path";
import { getDocumentByHash } from "../local-database";
import { KindleEmailService } from "./kindle-email";
import { ensureLinuxMtpEreadersMounted } from "./linux-mtp";
import { sendToMainWindow } from "../app/main-window";
import type { LyceumConversionOptions } from "../../src/lib/lyceum";
import type { KindleSendErrorCode } from "../../src/features/kindle/kindleSendPlan";
import electron from "electron";
import {
  announceUsbChange,
  getWindowsMtpEreaderDevices,
  scanUsbDevices,
  windowsMtpDeviceId,
  windowsMtpSendId,
} from "./usb-devices";
import { isForgotten, rememberDevice } from "./known-devices";
import type {
  KindleSendDevice,
  KindleSendBookInput,
  KindleSendOptions,
  KindleSendProgress,
  KindleSendItemResult,
  KindlePageNumbersMode,
} from "./kindle-send-types";
import {
  booksFolderOf,
  getKindleDestinationParts,
  copyFileToMtpKindle,
  copyFileToFilesystemKindle,
  copyKindleLibraryThumbnail,
  copyApnxToKindle,
} from "./kindle-copy";
import {
  prepareKindleTransferFile,
  kindleFailure,
  kindleErrorFromException,
  removeKindleTempDir,
  prepareKindleEmailFile,
} from "./kindle-prepare";

const { shell } = electron;

export async function listKindleSendDevices(): Promise<KindleSendDevice[]> {
  await ensureLinuxMtpEreadersMounted();
  const fsDevices = scanUsbDevices().map((device) => ({
    id: `fs:${device.id}`,
    name: device.name,
    kind: device.kind,
    isMtp: false,
    rootPath: device.rootPath,
    destinationLabel: path.join(device.rootPath, ...booksFolderOf(device)),
  } satisfies KindleSendDevice));

  const mtpDevices = (await getWindowsMtpEreaderDevices())
    .filter((device) => !isForgotten(windowsMtpDeviceId(device.devicePath)))
    .map((device) => ({
      id: windowsMtpSendId(device),
      name: rememberDevice(windowsMtpDeviceId(device.devicePath), device.kind, device.name).name,
      kind: device.kind,
      isMtp: true,
      devicePath: device.devicePath,
      storageName: device.storageName,
      destinationLabel: `${device.name}/${device.storageName}/${booksFolderOf(device).join("/")}`,
    } satisfies KindleSendDevice));

  return [...mtpDevices, ...fsDevices];
}

/**
 * Converts (when needed) and copies one book to the Kindle with its page
 * numbers (APNX) and library cover, reporting each step.
 */
export async function sendOneBookToKindle(
  book: KindleSendBookInput,
  device: KindleSendDevice,
  options: KindleSendOptions,
  onProgress?: KindleSendProgress,
  signal?: AbortSignal,
): Promise<KindleSendItemResult> {
  let tempDir: string | undefined;
  let keepStaging = false;
  try {
    onProgress?.(0.02, "preparing");
    const prepared = await prepareKindleTransferFile(book, device, options, onProgress, signal);
    tempDir = prepared.tempDir;
    if (!prepared.success || !prepared.filePath || !prepared.fileName) {
      return kindleFailure(book, prepared.error || { code: "unknown" });
    }
    if (signal?.aborted) return kindleFailure(book, { code: "canceled" });

    onProgress?.(0.84, "copying");
    const destinationParts = getKindleDestinationParts(options, device, book.author);
    const copied = device.isMtp
      ? await copyFileToMtpKindle(prepared.filePath, device, destinationParts, prepared.fileName)
      : await copyFileToFilesystemKindle(prepared.filePath, device, destinationParts, prepared.fileName);
    // Windows MTP copies finish asynchronously: an unconfirmed copy still reads the staging file.
    keepStaging = device.isMtp && copied.success && !copied.verified;

    if (copied.success) {
      onProgress?.(0.92, "cover");
      try {
        await copyKindleLibraryThumbnail(prepared.filePath, book.fileHash, device);
      } catch (error) {
        console.warn("[kindle] Failed to write the cover to the Kindle library:", error);
      }
    }

    let pageCount: number | undefined;
    if (copied.success && prepared.apnxPath) {
      onProgress?.(0.96, "pageNumbers");
      try {
        const apnxCopied = await copyApnxToKindle(
          prepared.apnxPath,
          device,
          destinationParts,
          copied.outputName || prepared.fileName,
        );
        if (apnxCopied) pageCount = prepared.pageCount;
      } catch (error) {
        console.warn("[kindle] Failed to copy APNX:", error);
      }
    }

    if (!copied.success) {
      onProgress?.(1, "done");
      return kindleFailure(book, { code: "copy-failed", detail: copied.error });
    }
    onProgress?.(1, "done");
    if (copied.note) console.info(`[kindle] ${book.title}: ${copied.note}`);
    return {
      fileHash: book.fileHash,
      title: book.title,
      success: true,
      status: prepared.converted ? "converted" : "sent",
      outputName: copied.outputName,
      outputPath: copied.outputPath,
      outputFormat: path.extname(prepared.fileName).slice(1).toLowerCase(),
      verified: copied.verified,
      bytes: copied.bytes,
      note: copied.note,
      pageCount,
    };
  } catch (error) {
    return kindleFailure(book, kindleErrorFromException(error, signal));
  } finally {
    if (!keepStaging) await removeKindleTempDir(tempDir);
  }
}

/** A moved book leaves the computer through the system's bin, and only once its copy was checked. */
async function trashSentBook(book: KindleSendBookInput, result: KindleSendItemResult): Promise<boolean> {
  const filePath = getDocumentByHash(book.fileHash)?.filePath;
  if (!result.verified || !filePath || filePath !== book.filePath) return false;
  return shell.trashItem(filePath).then(() => true, () => false);
}

export async function sendBooksToKindle(options: KindleSendOptions): Promise<{
  success: boolean;
  device?: KindleSendDevice;
  sent: number;
  failed: number;
  results: KindleSendItemResult[];
  error?: string;
  errorCode?: KindleSendErrorCode;
}> {
  const devices = await listKindleSendDevices();
  const device = options.deviceId
    ? devices.find((candidate) => candidate.id === options.deviceId)
    : devices[0];

  if (!device) {
    return {
      success: false,
      sent: 0,
      failed: options.books.length,
      results: [],
      error: "no-device",
      errorCode: "no-device",
    };
  }

  const results: KindleSendItemResult[] = [];
  activeKindleSend?.abort();
  const controller = new AbortController();
  activeKindleSend = controller;

  try {
    for (const book of options.books) {
      if (controller.signal.aborted) {
        results.push(kindleFailure(book, { code: "canceled" }));
        continue;
      }
      const result = await sendOneBookToKindle(book, device, options, (progress, stage, detail) => {
        sendToMainWindow("kindle:send-progress", { fileHash: book.fileHash, progress, stage, detail });
      }, controller.signal);
      results.push(options.removeSource && result.success ? { ...result, sourceRemoved: await trashSentBook(book, result) } : result);
    }
  } finally {
    if (activeKindleSend === controller) activeKindleSend = null;
  }

  const sent = results.filter((result) => result.success).length;
  const failed = results.length - sent;
  announceUsbChange();

  return {
    success: failed === 0,
    device,
    sent,
    failed,
    results,
  };
}

/** One Kindle batch at a time; "kindle:cancel-send" aborts it. */
let activeKindleSend: AbortController | null = null;

/** Sanitizes renderer-provided Kindle send options. */
export function normalizeKindleSendOptions(options: KindleSendOptions): KindleSendOptions {
  return {
    ...options,
    books: Array.isArray(options?.books) ? options.books : [],
    convertToAzw3: options?.convertToAzw3 ?? true,
    preserveMetadata: options?.preserveMetadata ?? true,
    organizeByAuthor: options?.organizeByAuthor ?? false,
    removeSource: options?.removeSource === true,
    destination: options?.destination || undefined,
    pageNumbers: (["auto", "off", "target-count", "estimate"] as const).includes(options?.pageNumbers as KindlePageNumbersMode)
      ? options.pageNumbers
      : "estimate",
    charsPerPage: Number.isFinite(options?.charsPerPage) && Number(options.charsPerPage) >= 200
      ? Math.min(20000, Math.floor(Number(options.charsPerPage)))
      : undefined,
    conversionOptions: options?.conversionOptions && typeof options.conversionOptions === "object"
      ? options.conversionOptions
      : undefined,
  };
}

export interface KindleEmailSendOptions {
  books: KindleSendBookInput[];
  preserveMetadata?: boolean;
  convertPdfToEpub?: boolean;
  compressImages?: boolean;
  conversionOptions?: Pick<LyceumConversionOptions, "engine">;
}

/** Sends a batch by e-mail; "kindle:cancel-send" aborts it like a USB batch. */
export async function sendBooksByEmail(service: KindleEmailService, options: KindleEmailSendOptions) {
  const config = service.getPublicConfig();
  const books = Array.isArray(options?.books) ? options.books : [];
  const results: KindleSendItemResult[] = [];
  activeKindleSend?.abort();
  const controller = new AbortController();
  activeKindleSend = controller;
  try {
    for (const book of books) {
      const onProgress: KindleSendProgress = (progress, stage, detail) => {
        sendToMainWindow("kindle:send-progress", { fileHash: book.fileHash, progress, stage, detail });
      };
      if (controller.signal.aborted) {
        results.push(kindleFailure(book, { code: "canceled" }));
        continue;
      }
      let tempDir: string | undefined;
      try {
        onProgress(0.02, "preparing");
        const prepared = await prepareKindleEmailFile(book, {
          preserveMetadata: options?.preserveMetadata ?? true,
          convertPdfToEpub: options?.convertPdfToEpub ?? false,
          compressImages: options?.compressImages ?? false,
          conversionOptions: options?.conversionOptions,
          maxBytes: config.maxAttachmentBytes,
        }, onProgress, controller.signal);
        tempDir = prepared.tempDir;
        if (!prepared.success || !prepared.filePath || !prepared.fileName) {
          results.push(kindleFailure(book, prepared.error || { code: "unknown" }));
          onProgress(1, "done");
          continue;
        }
        if (controller.signal.aborted) {
          results.push(kindleFailure(book, { code: "canceled" }));
          continue;
        }
        onProgress(0.75, "sending");
        const sent = await service.send({ filePath: prepared.filePath, fileName: prepared.fileName }, book.title);
        onProgress(1, "done");
        results.push({
          fileHash: book.fileHash,
          title: book.title,
          success: true,
          status: prepared.converted ? "converted" : "sent",
          outputName: prepared.fileName,
          outputFormat: prepared.outputFormat,
          bytes: sent.bytes,
          verified: false,
        });
      } catch (error) {
        results.push(kindleFailure(book, kindleErrorFromException(error, controller.signal)));
        onProgress(1, "done");
      } finally {
        await removeKindleTempDir(tempDir);
      }
    }
  } finally {
    if (activeKindleSend === controller) activeKindleSend = null;
  }
  const sent = results.filter((result) => result.success).length;
  return { success: sent === results.length, sent, failed: results.length - sent, results };
}

/** Aborts the running USB or e-mail batch, if any. */
export function cancelKindleSend() {
  activeKindleSend?.abort();
}
