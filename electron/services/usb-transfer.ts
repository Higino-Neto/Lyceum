/** Books coming from an e-reader into a folder of the library. */
import fs from "node:fs";
import path from "node:path";
import { importableType } from "./catalog-formats";
import { getUniqueFilePath, moveFileAcrossDevices } from "./file-service";
import { stripKindleFileNameSuffix } from "./kindle-book-inspector";
import { existingLibraryFolder } from "./library-files";
import { copyFileFromVolume, removeFileFromVolume } from "./linux-mtp";
import { announceUsbChange, copyWindowsMtpBookToTemp, getUsbBook } from "./usb-devices";
import { say } from "../main-text";

export interface BringResult {
  success: boolean;
  imported: string[];
  /** Copied, but still on the device although they were to be moved. */
  kept: number;
  errors: string[];
}

/** "Title_B00ABCDEFG" and "Title [kf8-tbs-…]" are names for the device, not for a folder. */
export function libraryFileName(fileName: string): string {
  const extension = path.extname(fileName);
  const name = path.basename(fileName, extension).replace(/\s*\[kf8-tbs-[^\]]*\](?=\s*(?:\(\d+\))?$)/, "");
  return stripKindleFileNameSuffix(name) + extension;
}

/** One book, whole or not at all: the folder watcher never sees half a file. */
async function bringOne(sourcePath: string, targetDir: string): Promise<string> {
  // Windows gives the books of an MTP device no path of their own.
  const readable = sourcePath.startsWith("::") ? await copyWindowsMtpBookToTemp(sourcePath) : sourcePath;
  if (!readable) throw new Error(say("The device did not hand over the file", "O dispositivo não entregou o arquivo"));
  const targetPath = getUniqueFilePath(targetDir, libraryFileName(path.basename(readable)));
  const partial = path.join(targetDir, `.${path.basename(targetPath)}.part`);
  try {
    await copyFileFromVolume(readable, partial);
    const [from, to] = await Promise.all([fs.promises.stat(readable), fs.promises.stat(partial)]);
    if (from.size !== to.size) throw new Error(say("The copy is incomplete", "A cópia ficou incompleta"));
    moveFileAcrossDevices(partial, targetPath);
  } finally {
    await fs.promises.rm(partial, { force: true });
    if (readable !== sourcePath) await fs.promises.rm(readable, { force: true });
  }
  return targetPath;
}

export async function bringBooksFromDevice(fileHashes: string[], targetFolder: string | null, action: "move" | "copy"): Promise<BringResult> {
  const result: BringResult = { success: true, imported: [], kept: 0, errors: [] };
  const targetDir = existingLibraryFolder(targetFolder);
  if (!targetDir) return { ...result, success: false, errors: [say("The destination folder does not exist", "Pasta de destino não existe")] };

  for (const fileHash of new Set(fileHashes)) {
    const book = getUsbBook(fileHash);
    if (!book) {
      result.errors.push(say("The book is no longer on the device", "O livro não está mais no dispositivo"));
      continue;
    }
    const name = book.fileName || path.basename(book.filePath);
    try {
      if (!importableType(name)) throw new Error(say("Unsupported format", "Formato não suportado"));
      result.imported.push(path.basename(await bringOne(book.filePath, targetDir)));
    } catch (error) {
      result.errors.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    if (action !== "move") continue;
    try {
      if (book.filePath.startsWith("::")) throw new Error("Windows MTP");
      await removeFileFromVolume(book.filePath);
    } catch {
      result.kept += 1;
    }
  }
  if (action === "move" && result.imported.length > result.kept) announceUsbChange();
  result.success = result.errors.length === 0;
  return result;
}
