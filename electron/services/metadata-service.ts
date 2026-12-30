/** The one way metadata is saved: library, file, other formats of the book, history and undo. */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DocumentMetadataPatch } from "../../src/core/library/document-metadata";
import type { BookChange } from "../../src/core/library/library-books";
import { joinTags, splitTags } from "../../src/core/library/valueLists";
import { fieldsStoredInFile, type MetadataField } from "../../src/lib/lyceum/metadata/capabilities";
import type { BookFileMetadataFields as EditableBookMetadata } from "../../src/lib/lyceum/metadata/formats";
import { buildOpfDocument } from "../../src/lib/lyceum/metadata/opfDocument";
import type { DocumentRecord } from "../../src/types/LibraryTypes";
import type { BookSave, BookState } from "../infrastructure/sqlite-library-book-repository";

export interface MetadataSettings {
  writeToFile: boolean;
  keepBackup: boolean;
  /** Also writes "<book>.opf" beside the book, for programs that read it. */
  sidecar: boolean;
}
export const DEFAULT_METADATA_SETTINGS: MetadataSettings = { writeToFile: true, keepBackup: true, sidecar: false };

export type MetadataChange = BookChange;
export type WriteOutcome = "written" | "pending" | "library";
export interface MetadataSaveItem { from: string; fileHash: string; outcome: WriteOutcome; warnings: string[] }
export interface MetadataSaveResult { batchId: string; items: MetadataSaveItem[] }

/** What the worker answers after writing a file. */
export interface FileWriteResult {
  fileResult: { success: boolean; warnings: string[]; error?: string };
  embedded?: EditableBookMetadata;
  fileHash?: string;
  fileSize?: number;
}

export interface MetadataServiceOptions {
  byHash(fileHash: string): DocumentRecord | undefined;
  byId(id: number): DocumentRecord | undefined;
  pending(): DocumentRecord[];
  /** Changes the library: the book, and with it every file that follows it. */
  save(changes: MetadataChange[]): BookSave;
  restore(before: BookState): number[];
  setFileState(id: number, state: { pending?: boolean; embedded?: EditableBookMetadata }): void;
  history: {
    add(batchId: string, before: BookState): void;
    take(batchId: string): BookState | null;
  };
  writeFile(input: { filePath: string; fileType: string | null; metadata: EditableBookMetadata; backupPath: string }): Promise<FileWriteResult>;
  updateIdentity(from: string, to: string, filePath: string, fileSize: number): void;
  replaced(from: string, to: string, filePath: string): void;
  /** On screen now: its file is written when the reader leaves it. */
  isOpen(fileHash: string): boolean;
  settings(): MetadataSettings;
  backupFolder: string;
}

type TextField = Exclude<keyof DocumentMetadataPatch, "rating">;
const TEXT_FIELDS: readonly TextField[] = [
  "title", "author", "description", "isbn", "publisher", "publishDate", "language", "identifier", "asin", "subject",
  "series", "seriesIndex", "authorSort", "titleSort", "subtitle", "translator", "mainSubject", "mainSubjectLabel",
];
const SIDECAR_MARK = "<!-- Lyceum -->";
const BACKUP_LIMIT = 1024 ** 3;
const BACKUP_AGE = 30 * 24 * 3600 * 1000;

/** Keeps known fields only, as trimmed text. A book always has a title. */
export function cleanPatch(value: unknown): DocumentMetadataPatch {
  const source = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const patch: DocumentMetadataPatch = {};
  for (const field of TEXT_FIELDS) {
    const text = source[field];
    if (text === null) patch[field] = "";
    else if (typeof text === "string" || typeof text === "number") patch[field] = String(text).trim().slice(0, 100_000);
  }
  if (!patch.title) delete patch.title;
  if (typeof source.rating === "number" && Number.isFinite(source.rating)) patch.rating = Math.min(10, Math.max(0, source.rating));
  return patch;
}

/** The main subject leads the tags of the file, where other programs show it. */
export function fileSubjects(document: Pick<DocumentRecord, "subject" | "mainSubjectLabel">): string {
  return joinTags([document.mainSubjectLabel ?? "", ...splitTags(document.subject)]);
}

/** What the library says, for the file. `null` was never filled in and says nothing about the file. */
export function metadataForFile(document: DocumentRecord): EditableBookMetadata {
  const fields = new Set<MetadataField>(fieldsStoredInFile(document.fileType));
  const metadata: Record<string, string | number | undefined> = {};
  for (const field of TEXT_FIELDS) {
    // The identifier belongs to the file: fonts and reading apps depend on it.
    if (field === "identifier" || !fields.has(field as MetadataField)) continue;
    metadata[field] = document[field as keyof DocumentRecord] as string | null ?? undefined;
  }
  if (document.subject !== null || document.mainSubjectLabel) metadata.subject = fileSubjects(document);
  if (document.subtitle && metadata.title && !String(metadata.title).includes(document.subtitle)) {
    metadata.title = `${metadata.title}: ${document.subtitle}`;
  }
  if (fields.has("rating") && document.rating) metadata.rating = document.rating;
  return metadata as EditableBookMetadata;
}

/**
 * Another program changed the file. A field goes to the library when the file
 * says something else than the last time it was read; when that is not known,
 * only what the library lacks.
 */
export function changesFromFile(document: DocumentRecord, now: EditableBookMetadata): DocumentMetadataPatch {
  let before: EditableBookMetadata | null = null;
  try {
    before = document.embeddedMetadata ? JSON.parse(document.embeddedMetadata) as EditableBookMetadata : null;
  } catch { /* As if never read. */ }
  const patch: DocumentMetadataPatch = {};
  for (const field of TEXT_FIELDS) {
    const value = (now as Record<string, unknown>)[field];
    const old = before ? (before as Record<string, unknown>)[field] : undefined;
    const stored = document[field as keyof DocumentRecord];
    if (before ? (value ?? "") !== (old ?? "") : Boolean(value) && !stored) patch[field] = typeof value === "string" ? value : "";
  }
  if (!patch.title) delete patch.title;
  else if (document.subtitle && patch.title === `${document.title}: ${document.subtitle}`) delete patch.title;
  if (patch.subject && document.mainSubjectLabel) {
    const label = document.mainSubjectLabel.toLowerCase();
    patch.subject = joinTags(splitTags(patch.subject).filter((tag) => tag.toLowerCase() !== label));
  }
  return patch;
}

export function createMetadataService(options: MetadataServiceOptions) {
  // One file at a time, and never two changes to the same book at once.
  let queue: Promise<unknown> = Promise.resolve();
  const inOrder = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task, task);
    queue = run.catch(() => undefined);
    return run;
  };

  async function pruneBackups() {
    const names = await fs.promises.readdir(options.backupFolder).catch(() => [] as string[]);
    const files = (await Promise.all(names.map(async (name) => {
      const file = path.join(options.backupFolder, name);
      const stats = await fs.promises.stat(file).catch(() => null);
      return stats?.isFile() ? { file, size: stats.size, at: stats.mtimeMs } : null;
    }))).filter((entry) => entry !== null).sort((a, b) => b.at - a.at);
    let total = 0;
    for (const [index, entry] of files.entries()) {
      total += entry.size;
      if (index > 0 && (total > BACKUP_LIMIT || Date.now() - entry.at > BACKUP_AGE)) await fs.promises.rm(entry.file, { force: true });
    }
  }

  async function writeSidecar(document: DocumentRecord) {
    const file = document.filePath.replace(/\.[^./\\]+$/, "") + ".opf";
    const existing = await fs.promises.readFile(file, "utf8").catch(() => null);
    // Not ours: another program keeps its own data there.
    if (existing !== null && !existing.includes(SIDECAR_MARK)) return;
    const fields: EditableBookMetadata = {
      ...metadataForFile({ ...document, fileType: "epub" }),
      identifier: undefined,
    };
    const xml = buildOpfDocument(fields, { uuid: document.fileHash }).replace(/\?>\n/, `?>\n${SIDECAR_MARK}\n`);
    await fs.promises.writeFile(`${file}.lyceum-tmp`, xml, "utf8");
    await fs.promises.rename(`${file}.lyceum-tmp`, file);
  }

  /** Brings the file of a document up to date with the library. `clearRating`: it was taken off just now, not merely unknown. */
  async function writeDocument(id: number, defer: boolean, clearRating = false): Promise<MetadataSaveItem> {
    const document = { ...options.byId(id)! };
    const item = (outcome: WriteOutcome, fileHash = document.fileHash, warnings: string[] = []): MetadataSaveItem =>
      ({ from: document.fileHash, fileHash, outcome, warnings });
    const settings = options.settings();
    if (!document.filePath || !fs.existsSync(document.filePath)) return item("library", document.fileHash, ["Arquivo nao encontrado"]);
    if (settings.sidecar) {
      await writeSidecar(document).catch((error) => console.warn("[Metadata] Could not write the .opf file:", error));
    }
    if (!settings.writeToFile || fieldsStoredInFile(document.fileType).length === 0) {
      options.setFileState(id, { pending: false });
      return item("library");
    }
    if (defer || options.isOpen(document.fileHash)) {
      options.setFileState(id, { pending: true });
      return item("pending");
    }
    const backupPath = path.join(options.backupFolder, `${id}-${Date.now()}${path.extname(document.filePath)}`);
    let keep = settings.keepBackup;
    try {
      const mutation = await options.writeFile({
        filePath: document.filePath, fileType: document.fileType, metadata: { ...metadataForFile(document), ...(clearRating ? { rating: 0 } : {}) }, backupPath,
      });
      options.setFileState(id, { pending: false, embedded: mutation.embedded });
      if (!mutation.fileResult.success) {
        keep = false;
        return item("library", document.fileHash, [mutation.fileResult.error ?? "", ...mutation.fileResult.warnings].filter(Boolean));
      }
      const from = options.byId(id)?.fileHash ?? document.fileHash;
      const to = mutation.fileHash ?? from;
      // The library scan may have seen the new file first; then it is already known.
      if (from !== to) {
        options.updateIdentity(from, to, document.filePath, mutation.fileSize ?? fs.statSync(document.filePath).size);
      }
      if (document.fileHash !== to) options.replaced(document.fileHash, to, document.filePath);
      return item("written", to, mutation.fileResult.warnings);
    } catch (error) {
      options.setFileState(id, { pending: false });
      return item("library", document.fileHash, [error instanceof Error ? error.message : String(error)]);
    } finally {
      if (!keep) await fs.promises.rm(backupPath, { force: true }).catch(() => undefined);
    }
  }

  async function writeChanged(changed: readonly number[], before: BookState, defer: boolean, onProgress?: (done: number, total: number) => void) {
    const rated = new Set(before.files.filter((file) => Number(file.rating) > 0).map((file) => Number(file.id)));
    const items: MetadataSaveItem[] = [];
    for (const [index, id] of changed.entries()) {
      items.push(await writeDocument(id, defer, rated.has(id) && !options.byId(id)!.rating));
      onProgress?.(index + 1, changed.length);
    }
    return items;
  }

  return {
    /** `defer`: the file waits until the book leaves the screen. */
    save: (changes: MetadataChange[], defer = false, onProgress?: (done: number, total: number) => void) => inOrder(async (): Promise<MetadataSaveResult> => {
      const batchId = randomUUID();
      const asked = [...new Set(changes.flatMap(({ fileHash }) => options.byHash(fileHash)?.id ?? []))];
      const { before, changed } = options.save(changes.map((change) => ({ ...change, patch: cleanPatch(change.patch) })));
      options.history.add(batchId, before);
      const items = await writeChanged(changed, before, defer, onProgress);
      for (const id of asked.filter((other) => !changed.includes(other))) {
        const { fileHash } = options.byId(id)!;
        items.push({ from: fileHash, fileHash, outcome: "library", warnings: [] });
      }
      await pruneBackups().catch(() => undefined);
      return { batchId, items };
    }),
    undo: (batchId: string) => inOrder(async (): Promise<MetadataSaveResult> => {
      const before = options.history.take(batchId);
      if (!before) return { batchId, items: [] };
      // What each file has now, to know when its stars go away.
      const now: BookState = { ...before, files: before.files.map((file) => ({ id: file.id, rating: options.byId(Number(file.id))?.rating ?? 0 })) };
      const items = await writeChanged(options.restore(before), now, false);
      await pruneBackups().catch(() => undefined);
      return { batchId, items };
    }),
    /** Something the file carries changed outside of `save` (a rating). */
    markPending(fileHash: string) {
      const document = options.byHash(fileHash);
      if (document && options.settings().writeToFile && fieldsStoredInFile(document.fileType).includes("rating")) {
        options.setFileState(document.id, { pending: true });
      }
    },
    /** Writes what was waiting for books to be closed. */
    flush: () => inOrder(async () => {
      let written = 0;
      if (!options.settings().writeToFile) return written;
      for (const document of options.pending()) {
        if (options.isOpen(document.fileHash)) continue;
        if ((await writeDocument(document.id, false)).outcome === "written") written += 1;
      }
      return written;
    }),
  };
}

export type MetadataService = ReturnType<typeof createMetadataService>;
