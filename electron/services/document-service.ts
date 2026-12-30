import { fileNameFor } from "../../src/core/library/naming";
import fs from "node:fs";
import path from "node:path";
import electron from "electron";
import {
  getDocumentByHash,
  getDocumentByFilePath,
  getDocumentByPath,
  updateLastOpened,
  updateDocumentPath,
  updateDocumentFileType,
  
  
  updateTitle,
  updateAuthor,
  addDocument,
  deleteDocument,
  getSourceFolders,
  type DocumentRecord,
} from "../local-database";
import {
  LIBRARY_PATH,
  USER_DATA_PATH,
  getUniqueFilePath,
  
  inferFileTypeFromPath,
  toReadableFileType,
} from "./file-service";
import { findFileByHashInWorker, hashFile, readAndHash, openAndProcess } from "../workers/processingClient";
import { prepareReaderCopy, readerStrategyForPath, ReaderOpenError, type ReaderErrorCode } from "./reader-format-service";
import { opensAsPages } from "./page-reader";
import { processFile } from "./library-service";
import type { BookFileType } from "../../src/types/LibraryTypes";
import { say } from "../main-text";

const { app } = electron;

type ReopenedDocumentResult = {
  fileBuffer?: ArrayBuffer;
  fileHash?: string;
  filePath?: string;
  fileType?: "pdf" | "epub";
  fileName?: string;
  foundAt?: string;
  /** File actually rendered when the book was converted for the reader. */
  readerPath?: string;
  converted?: boolean;
  error?: string;
  message?: string;
  readerErrorCode?: ReaderErrorCode;
};

interface ReadableFile {
  fileBuffer?: ArrayBuffer;
  fileHash: string;
  fileType: "pdf" | "epub";
  readerPath: string;
  converted: boolean;
}

function toArrayBuffer(buffer: Buffer): ArrayBuffer {
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
}

/**
 * Reads what the reader renders for `filePath`: the file itself for PDF/EPUB,
 * otherwise a cached EPUB/PDF copy. The hash is always the original file's,
 * so progress and library records stay attached to the real book.
 */
async function loadReadableFile(filePath: string, metadataOnly: boolean, knownHash?: string): Promise<ReadableFile> {
  const strategy = readerStrategyForPath(filePath);
  if (strategy.kind === "pdf" || strategy.kind === "epub") {
    // metadataOnly: the reader streams the file (lyceum-pdf:// / lyceum-epub://),
    // so only the identity is needed. A trusted hash skips reading it at all.
    if (metadataOnly && knownHash) {
      return { fileBuffer: undefined, fileHash: knownHash, fileType: strategy.kind, readerPath: filePath, converted: false };
    }
    const file = metadataOnly ? await hashFile(filePath) : await readAndHash(filePath);
    return {
      fileBuffer: "buffer" in file ? file.buffer : undefined,
      fileHash: file.fileHash,
      fileType: strategy.kind,
      readerPath: filePath,
      converted: false,
    };
  }
  const fileHash = knownHash || (await hashFile(filePath)).fileHash;
  if (opensAsPages(filePath)) {
    // Its pages come from the book itself; the EPUB copy is only made if the
    // usual reader is asked for (page-reader:prepare-usual).
    return { fileBuffer: undefined, fileHash, fileType: "epub", readerPath: filePath, converted: true };
  }
  const copy = await prepareReaderCopy(filePath, fileHash);
  const fileBuffer = metadataOnly
    ? undefined
    : toArrayBuffer(await fs.promises.readFile(copy.readPath));
  return { fileBuffer, fileHash, fileType: copy.fileType, readerPath: copy.readPath, converted: true };
}

/**
 * The stored hash, when the file at `filePath` is the one the library record
 * describes and is unchanged since (same path, size and mtime). Reopening a
 * book then skips hashing it (hundreds of MB for large PDFs).
 */
function trustedHash(document: DocumentRecord, filePath: string): string | undefined {
  if (!document.fileHash || !document.filePath || document.filePath !== filePath) return undefined;
  if (typeof document.fileSize !== "number" || typeof document.fileMtime !== "number") return undefined;
  try {
    const stats = fs.statSync(filePath);
    return stats.size === document.fileSize && Math.round(stats.mtimeMs) === document.fileMtime
      ? document.fileHash
      : undefined;
  } catch {
    return undefined;
  }
}

function readerErrorResult(error: unknown): ReopenedDocumentResult | null {
  if (!(error instanceof ReaderOpenError)) return null;
  return { error: "UNSUPPORTED_FORMAT", message: error.message, readerErrorCode: error.code };
}

function storedFileType(filePath: string, fallback?: string | null): BookFileType {
  const extension = path.extname(filePath).toLowerCase().replace(/^\./, "");
  return (extension || fallback || "pdf") as BookFileType;
}

/** The record of what is in the file now: another program may have changed it, or put another book there. */
async function currentRecord(document: DocumentRecord, filePath: string, fileHash: string): Promise<DocumentRecord> {
  if (document.fileHash === fileHash) return document;
  if (!getDocumentByHash(fileHash)) await processFile(filePath);
  return getDocumentByHash(fileHash) ?? document;
}

export interface OpenReadableFileOptions {
  /**
   * Read the book's bytes into `fileBuffer` (default true). Callers whose
   * reader streams the file (lyceum-pdf:// for PDFs, lyceum-epub:// for EPUBs)
   * pass false so a large book is not loaded into memory and copied over IPC.
   */
  readBuffer?: boolean;
}

export async function openReadableFile(
  filePath: string,
  options: OpenReadableFileOptions = {},
): Promise<(DocumentRecord & { fileBuffer: ArrayBuffer; fileType: "pdf" | "epub"; title: string; readerPath: string; converted: boolean }) | null> {
  const title = path.basename(filePath, path.extname(filePath));
  const thumbnailsDir = path.join(app.getPath("userData"), "thumbnails");
  const strategy = readerStrategyForPath(filePath);
  const isNative = strategy.kind === "pdf" || strategy.kind === "epub";
  const skipBuffer = options.readBuffer === false;

  const existingByPath = getDocumentByFilePath(filePath);
  if (existingByPath) {
    const readable = await loadReadableFile(filePath, skipBuffer, skipBuffer ? trustedHash(existingByPath, filePath) : undefined);
    const record = await currentRecord(existingByPath, filePath, readable.fileHash);
    updateLastOpened(record.fileHash);
    return {
      ...record,
      fileHash: readable.fileHash,
      filePath,
      fileBuffer: readable.fileBuffer!,
      fileType: readable.fileType,
      readerPath: readable.readerPath,
      converted: readable.converted,
      title,
    };
  }

  const bookFileType = storedFileType(filePath);
  // Thumbnails/page counts for converted formats are filled in later by the
  // library's thumbnail queue; inspection here only understands PDF/EPUB.
  const nativeWithoutBuffer = skipBuffer && isNative;
  const processed = isNative
    ? await openAndProcess({ filePath, thumbnailsDir, fileType: inferFileTypeFromPath(filePath), includeBuffer: !nativeWithoutBuffer })
    : { ...(await hashFile(filePath)), thumbnailPath: undefined, numPages: 1, buffer: undefined };
  const readable = isNative && (processed.buffer || nativeWithoutBuffer)
    ? { fileBuffer: processed.buffer, fileHash: processed.fileHash, fileType: inferFileTypeFromPath(filePath), readerPath: filePath, converted: false }
    : await loadReadableFile(filePath, skipBuffer, processed.fileHash);

  const existingByHash = getDocumentByHash(processed.fileHash);
  if (existingByHash) {
    updateLastOpened(existingByHash.fileHash);
    return {
      ...existingByHash,
      filePath,
      fileBuffer: readable.fileBuffer!,
      fileType: readable.fileType,
      readerPath: readable.readerPath,
      converted: readable.converted,
      title,
    };
  }

  addDocument(
    title,
    filePath,
    processed.fileHash,
    processed.thumbnailPath || undefined,
    processed.numPages ?? 1,
    isNative ? readable.fileType : bookFileType,
  );

  const doc = getDocumentByHash(processed.fileHash);
  if (!doc) return null;
  return {
    ...doc,
    filePath,
    fileBuffer: readable.fileBuffer!,
    fileType: readable.fileType,
    readerPath: readable.readerPath,
    converted: readable.converted,
    title,
  };
}

function getReopenSearchPaths(): string[] {
  const paths = [
    LIBRARY_PATH(),
    USER_DATA_PATH(),
    ...getSourceFolders().map((folder) => folder.path),
  ];
  return Array.from(new Set(paths.filter(Boolean).map((candidate) => path.resolve(candidate))));
}

function formatOpenedDocumentResult(
  document: DocumentRecord & {
    fileBuffer: ArrayBuffer;
    fileType: "pdf" | "epub";
    title: string;
    readerPath: string;
    converted: boolean;
  },
  foundAt?: string,
): ReopenedDocumentResult {
  return {
    fileBuffer: document.fileBuffer,
    fileHash: document.fileHash,
    filePath: document.filePath,
    fileType: document.fileType,
    fileName: document.title || document.fileName || path.basename(document.filePath || ""),
    foundAt,
    readerPath: document.readerPath,
    converted: document.converted,
  };
}

export async function reopenDocument(
  filePath?: string,
  fileHash?: string,
  metadataOnly = false,
): Promise<ReopenedDocumentResult> {
  try {
    if (!fileHash && !filePath) {
      return { error: "FILE_NOT_FOUND", message: say("No file was given", "Nenhum parâmetro fornecido") };
    }

    let knownDocument: DocumentRecord | undefined;

    if (filePath) {
      knownDocument = getDocumentByPath(filePath) || getDocumentByHash(fileHash || "");
    } else if (fileHash) {
      knownDocument = getDocumentByHash(fileHash);
    }

    const candidatePaths = Array.from(
      new Set([knownDocument?.filePath, filePath].filter((candidate): candidate is string => Boolean(candidate))),
    );
    const existingCandidatePath = candidatePaths.find((candidate) => fs.existsSync(candidate));

    if (existingCandidatePath) {
      if (!knownDocument) {
        const openedDocument = await openReadableFile(existingCandidatePath);
        if (!openedDocument) {
          return { error: "READ_ERROR", message: say("The file could not be read", "Erro ao ler o arquivo") };
        }
        const result = formatOpenedDocumentResult(openedDocument);
        if (metadataOnly) result.fileBuffer = undefined;
        return result;
      }

      const readable = await loadReadableFile(
        existingCandidatePath,
        metadataOnly,
        trustedHash(knownDocument, existingCandidatePath),
      );
      const hash = readable.fileHash;
      knownDocument = await currentRecord(knownDocument, existingCandidatePath, hash);

      if (existingCandidatePath !== knownDocument.filePath && hash === knownDocument.fileHash) {
        updateDocumentPath(knownDocument.fileHash, existingCandidatePath);
      }

      // Converted formats keep their real type (mobi, docx...) in the library.
      if (!readable.converted) {
        const inferredFileType = inferFileTypeFromPath(
          existingCandidatePath,
          toReadableFileType(knownDocument.fileType),
        );
        if (inferredFileType !== knownDocument.fileType) {
          updateDocumentFileType(knownDocument.fileHash, inferredFileType);
        }
      }

      updateLastOpened(knownDocument.fileHash);

      return {
        fileBuffer: readable.fileBuffer,
        fileHash: hash,
        filePath: existingCandidatePath,
        fileType: readable.fileType,
        fileName: knownDocument.title,
        foundAt: existingCandidatePath !== knownDocument.filePath ? existingCandidatePath : undefined,
        readerPath: readable.readerPath,
        converted: readable.converted,
      };
    }

    if (!fileHash) {
      return { error: "FILE_NOT_FOUND", message: say("File not found: it was moved or deleted", "Arquivo não encontrado e hash não fornecido") };
    }

    const foundPath = await findFileByHashInWorker(fileHash, getReopenSearchPaths(), knownDocument?.fileSize);

    if (!foundPath) {
      return { error: "FILE_NOT_FOUND", message: say("File not found: it was moved or deleted", "Arquivo não encontrado em nenhuma pasta da biblioteca") };
    }

    if (!knownDocument) {
      const openedDocument = await openReadableFile(foundPath);
      if (!openedDocument) {
        return { error: "READ_ERROR", message: say("The file could not be read", "Erro ao ler o arquivo") };
      }
      const result = formatOpenedDocumentResult(openedDocument, foundPath);
      if (metadataOnly) result.fileBuffer = undefined;
      return result;
    }

    updateDocumentPath(fileHash, foundPath);
    updateLastOpened(fileHash);
    const readable = await loadReadableFile(foundPath, metadataOnly);
    if (!readable.converted) {
      const inferredFileType = inferFileTypeFromPath(foundPath, toReadableFileType(knownDocument.fileType));
      if (inferredFileType !== knownDocument.fileType) {
        updateDocumentFileType(fileHash, inferredFileType);
      }
    }

    return {
      fileBuffer: readable.fileBuffer,
      fileHash: readable.fileHash,
      filePath: foundPath,
      fileType: readable.fileType,
      fileName: knownDocument.title,
      foundAt: foundPath,
      readerPath: readable.readerPath,
      converted: readable.converted,
    };
  } catch (error) {
    const readerError = readerErrorResult(error);
    if (readerError) return readerError;
    console.error("[DocumentService] reopen error:", error);
    return { error: "READ_ERROR", message: say("The file could not be read", "Erro ao ler o arquivo") };
  }
}

/** A new name for the file, which stays in its folder and keeps its extension. */
export function renameBookFile(fileHash: string, newName: string): { success: true; filePath: string } | { success: false; error: string } {
  const doc = getDocumentByHash(fileHash);
  if (!doc?.filePath || !fs.existsSync(doc.filePath)) return { success: false, error: say("File not found", "Arquivo não encontrado") };
  const name = fileNameFor(newName);
  if (!name) return { success: false, error: say("Invalid file name", "Nome de arquivo inválido") };
  const requested = path.join(path.dirname(doc.filePath), `${name}${path.extname(doc.filePath)}`);
  if (path.resolve(requested) === path.resolve(doc.filePath)) return { success: true, filePath: doc.filePath };
  const filePath = getUniqueFilePath(path.dirname(requested), path.basename(requested));
  try {
    fs.renameSync(doc.filePath, filePath);
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
  updateDocumentPath(fileHash, filePath);
  return { success: true, filePath };
}

export async function renameBook(
  fileHash: string,
  newTitle: string,
  newAuthor: string,
): Promise<{ success: boolean; error?: string }> {
  try {
    const doc = getDocumentByHash(fileHash);
    if (!doc) {
      return { success: false, error: say("Book not found", "Documento não encontrado") };
    }

    let filePath = doc.filePath;
    if (!filePath || !fs.existsSync(filePath)) {
      const searchPaths = [LIBRARY_PATH(), USER_DATA_PATH()];
      const foundPath = await findFileByHashInWorker(fileHash, searchPaths, doc.fileSize);
      if (!foundPath) {
        return { success: false, error: say("File not found: it was moved or deleted", "Arquivo não encontrado em nenhuma pasta da biblioteca") };
      }
      filePath = foundPath;
      updateDocumentPath(fileHash, foundPath);
    }

    const dir = path.dirname(filePath);
    const ext = path.extname(filePath);
    const safeTitle = fileNameFor(newTitle);
    if (!safeTitle) return { success: false, error: say("The title cannot be used as a file name", "Título inválido para nome de arquivo") };
    const newFileName = `${safeTitle}${ext}`;
    const requestedPath = path.join(dir, newFileName);
    const newFilePath = path.resolve(filePath) === path.resolve(requestedPath)
      ? filePath
      : getUniqueFilePath(dir, newFileName);

    if (filePath !== newFilePath) {
      fs.renameSync(filePath, newFilePath);
      updateDocumentPath(fileHash, newFilePath);
    }

    updateTitle(fileHash, newTitle.trim());
    updateAuthor(fileHash, newAuthor || null);

    return { success: true };
  } catch (error) {
    console.error("[DocumentService] rename error:", error);
    return { success: false, error: String(error) };
  }
}

/** Takes a book out of the library, and its file to the trash of the system when asked to. */
export async function deleteBook(
  fileHash: string,
  deleteFile: boolean = false,
): Promise<{ success: boolean; error?: string }> {
  const doc = getDocumentByHash(fileHash);
  if (!doc) return { success: false, error: "Document not found" };

  if (deleteFile && doc.filePath && fs.existsSync(doc.filePath)) {
    try {
      await electron.shell.trashItem(doc.filePath);
    } catch (error) {
      console.warn("[DocumentService] The file could not go to the trash:", error);
      return { success: false, error: say("The file could not be moved to the trash", "Não foi possível mandar o arquivo para a lixeira") };
    }
  }

  return deleteDocument(fileHash);
}
