/** Metadata and covers of the books that are on an e-reader, written in the files there. */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DocumentMetadataPatch } from "../../src/core/library/document-metadata";
import type { CoverCrop, CoverMode } from "../../src/core/library/coverCrop";
import { fieldsStoredInFile } from "../../src/lib/lyceum/metadata/capabilities";
import type { DocumentRecord } from "../../src/types/LibraryTypes";
import { applyBookCoverInWorker, writeBookMetadataInWorker } from "../workers/processingClient";
import { copyFileFromVolume, replaceFileOnVolume } from "./linux-mtp";
import { cleanPatch, metadataForFile, type MetadataChange, type MetadataSaveItem, type MetadataSaveResult } from "./metadata-service";
import { announceUsbChange, getUsbBook, rereadUsbBooks, scanUsbDevices } from "./usb-devices";
import { copyKindleLibraryThumbnail } from "./kindle-copy";
import { type KindleSendDevice } from "./kindle-send-types";
import { say } from "../main-text";

const KINDLE_FAMILY = new Set(["azw3", "azw", "mobi", "prc"]);

/** Books of a device have a hash of their own. Windows gives the ones of an MTP device no path to write to. */
export const isWritableDeviceBook = (fileHash: string) => fileHash.startsWith("usb:");

/** The text of a protected book, and what is around it, belong to its shop: writing could make it stop opening. */
export function isProtectedKindleFile(filePath: string): boolean {
  const file = fs.openSync(filePath, "r");
  try {
    const read = (length: number, position: number) => {
      const bytes = Buffer.alloc(length);
      return fs.readSync(file, bytes, 0, length, position) === length ? bytes : null;
    };
    const recordZero = read(4, 78)?.readUInt32BE(0);
    return recordZero !== undefined && read(2, recordZero + 12)?.readUInt16BE(0) !== 0;
  } finally {
    fs.closeSync(file);
  }
}

/** Only what was changed, as the file keeps it. */
export function patchForFile(book: DocumentRecord, patch: DocumentMetadataPatch): ReturnType<typeof metadataForFile> {
  const stored = new Set<string>(fieldsStoredInFile(book.fileType));
  const all = metadataForFile({ ...book, ...patch } as DocumentRecord) as Record<string, unknown>;
  return Object.fromEntries(Object.keys(patch).filter((field) => stored.has(field)).map((field) => [field, all[field]]));
}

const deviceOf = (book: DocumentRecord) =>
  scanUsbDevices().find((device) => !path.relative(device.rootPath, book.filePath).startsWith(".."));

const asSendDevice = (device: { id: string; name: string; rootPath: string; kind: KindleSendDevice["kind"] }): KindleSendDevice =>
  ({ id: device.id, name: device.name, kind: device.kind, isMtp: false, rootPath: device.rootPath, destinationLabel: device.rootPath });

interface Work { fileHash: string; warnings: string[]; written: boolean; error?: string }

export function createDeviceBooks(options: { backupFolder: string; thumbnailsFolder(): string }) {
  let queue: Promise<unknown> = Promise.resolve();
  const inOrder = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task, task);
    queue = run.catch(() => undefined);
    return run;
  };
  /** Undone while the app is open: a device is not the library. */
  const history = new Map<string, MetadataChange[]>();

  /** The book is changed in a copy on the computer, and only a whole one goes back. */
  async function rewrite(
    book: DocumentRecord,
    change: (copy: string) => Promise<{ success: boolean; warnings: string[]; error?: string }>,
    newCover: boolean,
  ): Promise<Omit<Work, "fileHash">> {
    const folder = await fs.promises.mkdtemp(path.join(os.tmpdir(), "lyceum-device-"));
    const copy = path.join(folder, path.basename(book.filePath));
    try {
      await copyFileFromVolume(book.filePath, copy);
      if (KINDLE_FAMILY.has(String(book.fileType)) && isProtectedKindleFile(copy)) {
        return { written: false, warnings: [], error: say("Protected book (DRM): the file cannot be changed.", "Livro protegido (DRM): o arquivo não pode ser alterado.") };
      }
      const backup = path.join(options.backupFolder, `device-${Date.now()}-${path.basename(book.filePath)}`);
      await fs.promises.mkdir(options.backupFolder, { recursive: true });
      await fs.promises.copyFile(copy, backup);
      const result = await change(copy);
      if (!result.success) return { written: false, warnings: result.warnings, error: result.error };
      await replaceFileOnVolume(copy, book.filePath, backup);
      const device = deviceOf(book);
      if (newCover && device) {
        // The library of the Kindle shows this picture, and not the one inside the book.
        await copyKindleLibraryThumbnail(copy, book.fileHash, asSendDevice(device)).catch((error) => console.warn("[device] Cover of the Kindle library:", error));
      }
      return { written: true, warnings: result.warnings };
    } catch (error) {
      return { written: false, warnings: [], error: error instanceof Error ? error.message : String(error) };
    } finally {
      await fs.promises.rm(folder, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  async function saveNow(changes: MetadataChange[], record: boolean, onProgress?: (done: number, total: number) => void): Promise<MetadataSaveResult> {
    const batchId = `device:${randomUUID()}`;
    const done: { from: string; filePath: string; work: Omit<Work, "fileHash">; before: DocumentMetadataPatch }[] = [];
    const items: MetadataSaveItem[] = [];
    for (const [index, { fileHash, patch }] of changes.entries()) {
      const book = getUsbBook(fileHash);
      if (!book) {
        items.push({ from: fileHash, fileHash, outcome: "library", warnings: [say("The book is no longer on the device", "O livro não está mais no dispositivo")] });
        continue;
      }
      const clean = cleanPatch(patch);
      const metadata = patchForFile(book, clean);
      const before = Object.fromEntries(Object.keys(metadata).map((field) => [field, String(book[field as keyof DocumentRecord] ?? "")]));
      const work = Object.keys(metadata).length === 0
        ? { written: false, warnings: [] }
        : await rewrite(book, async (copy) => (await writeBookMetadataInWorker({
          filePath: copy, fileType: book.fileType, metadata, backupPath: `${copy}.before`,
        })).fileResult, false);
      done.push({ from: fileHash, filePath: book.filePath, work, before });
      onProgress?.(index + 1, changes.length);
    }
    const now = await rereadUsbBooks(done.filter(({ work }) => work.written).map(({ filePath }) => filePath));
    const undo: MetadataChange[] = [];
    for (const { from, filePath, work, before } of done) {
      const fileHash = now.get(filePath)?.fileHash ?? from;
      if (work.written) undo.push({ fileHash, patch: before });
      items.push({ from, fileHash, outcome: work.written ? "written" : "library", warnings: [work.error ?? "", ...work.warnings].filter(Boolean) });
    }
    if (record) history.set(batchId, undo);
    if (undo.length > 0) announceUsbChange();
    return { batchId, items };
  }

  return {
    save: (changes: MetadataChange[], onProgress?: (done: number, total: number) => void) => inOrder(() => saveNow(changes, true, onProgress)),
    /** Null when the batch is not of a device. */
    undo(batchId: string): Promise<MetadataSaveResult> | null {
      const changes = history.get(batchId);
      if (!changes) return null;
      history.delete(batchId);
      return inOrder(() => saveNow(changes, false));
    },
    setCover: (fileHash: string, imagePath: string, mode: CoverMode, crop?: CoverCrop) => inOrder(async () => {
      const book = getUsbBook(fileHash);
      if (!book) return { success: false as const, error: say("The book is no longer on the device", "O livro não está mais no dispositivo") };
      // Only of the library, and a device has none: the book stays as it is.
      if (mode === "library") return { success: true as const, inFile: false, fileHash, thumbnailPath: book.thumbnailPath ?? undefined, warnings: [] };
      const work = await rewrite(book, async (copy) => (await applyBookCoverInWorker({
        filePath: copy, fileType: book.fileType, imagePath, crop, metadata: {}, thumbnailsDir: options.thumbnailsFolder(),
        mode,
      })).fileResult, true);
      if (!work.written) return { success: false as const, error: work.error ?? work.warnings[0] ?? say("The cover could not be updated", "Falha ao atualizar capa") };
      const now = (await rereadUsbBooks([book.filePath])).get(book.filePath);
      announceUsbChange();
      return { success: true as const, inFile: true, fileHash: now?.fileHash ?? fileHash, thumbnailPath: now?.thumbnailPath ?? undefined, warnings: work.warnings };
    }),
    /** The library of the Kindle shows again the cover the book has inside. */
    restoreCover: (fileHash: string) => inOrder(async () => {
      const book = getUsbBook(fileHash);
      const device = book && deviceOf(book);
      if (!book || !device) return { success: false as const, error: say("The book is no longer on the device", "O livro não está mais no dispositivo") };
      await copyKindleLibraryThumbnail(book.filePath, fileHash, asSendDevice(device));
      const now = (await rereadUsbBooks([book.filePath])).get(book.filePath);
      announceUsbChange();
      return { success: true as const, thumbnailPath: now?.thumbnailPath ?? undefined };
    }),
  };
}
export type DeviceBooks = ReturnType<typeof createDeviceBooks>;
