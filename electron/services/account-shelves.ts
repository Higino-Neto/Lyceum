/**
 * The books of the other devices of the account, as they said last, and the
 * list this computer says of itself. Only titles: the files come when asked for.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import electron from "electron";
import { accountBookHash, type ShelfBook } from "../../src/features/devices/account/model";
import type { DocumentRecord } from "../../src/types/LibraryTypes";
import { getAllDocuments } from "../local-database";

const { app } = electron;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** The server takes lists of up to 2 MB. */
const MAX_LIST = 1_800_000;
const OWN_FRESH_MS = 60_000;

interface KeptShelf { tag: string; books: DocumentRecord[] }

const folder = () => path.join(app.getPath("userData"), "account-books");
const fileOf = (deviceId: string) => path.join(folder(), `${deviceId}.json`);
const shelves = new Map<string, KeptShelf | null>();

function shelfOf(deviceId: string): KeptShelf | null {
  if (!UUID.test(deviceId)) return null;
  const kept = shelves.get(deviceId);
  if (kept !== undefined) return kept;
  let read: KeptShelf | null = null;
  try {
    const saved = JSON.parse(fs.readFileSync(fileOf(deviceId), "utf8")) as KeptShelf;
    if (typeof saved?.tag === "string" && Array.isArray(saved.books)) read = saved;
  } catch {
    /* Nothing was kept of it. */
  }
  shelves.set(deviceId, read);
  return read;
}

const text = (value: unknown, limit: number) => (typeof value === "string" ? value.slice(0, limit).trim() : "");
const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : 0);

function toRecord(deviceId: string, raw: unknown, index: number): DocumentRecord | null {
  const book = (raw ?? {}) as Partial<ShelfBook>;
  const key = typeof book.key === "string" ? book.key : "";
  const fileType = text(book.format, 12).toLowerCase();
  if (!key || key.length > 1000 || !/^[a-z0-9]+$/.test(fileType)) return null;
  const fileName = path.basename(text(book.name, 255)) || `${text(book.title, 200)}.${fileType}`;
  const at = new Date(Math.min(count(book.modified), 8.64e15)).toISOString();
  return {
    id: -1 - index, title: text(book.title, 500) || fileName, author: text(book.author, 300) || null, fileName, filePath: fileName,
    fileHash: accountBookHash(deviceId, key), folderPath: null, fileMtime: count(book.modified), fileType: fileType as DocumentRecord["fileType"],
    fileSize: count(book.size), numPages: count(book.pages), createdAt: at, lastOpenedAt: at, importedAt: at, updatedAt: at,
    currentPage: 1, currentZoom: null, currentScroll: null, annotations: null, thumbnailPath: null, isSynced: 0, category: null, isFavorite: 0,
    rating: 0, notes: null, description: null, isbn: null, publisher: null, publishDate: null, language: null, identifier: null, asin: null,
    subject: null, series: null, seriesIndex: null, authorSort: null, titleSort: null, processingStatus: "completed",
  };
}

/**
 * What the account says of its devices: the list of who left, or stopped sharing,
 * goes away here too. Answers with the ones whose list has to be read again.
 */
export function followAccountShelves(devices: ReadonlyArray<{ id: string; tag: string | null }>): { stale: string[]; changed: boolean } {
  const shared = new Map(devices.filter(({ id, tag }) => UUID.test(id) && tag).map(({ id, tag }) => [id, tag!]));
  let changed = false;
  for (const file of fs.existsSync(folder()) ? fs.readdirSync(folder()) : []) {
    const id = path.basename(file, ".json");
    if (shared.has(id)) continue;
    fs.rmSync(path.join(folder(), file), { force: true });
    shelves.delete(id);
    changed = true;
  }
  return { stale: [...shared].filter(([id, tag]) => shelfOf(id)?.tag !== tag).map(([id]) => id), changed };
}

export function keepAccountShelf(deviceId: string, tag: string, books: readonly unknown[]): boolean {
  if (!UUID.test(deviceId)) return false;
  const kept = { tag, books: books.flatMap((book, index) => toRecord(deviceId, book, index) ?? []) };
  shelves.set(deviceId, kept);
  try {
    fs.mkdirSync(folder(), { recursive: true });
    const partial = `${fileOf(deviceId)}.tmp`;
    fs.writeFileSync(partial, JSON.stringify(kept));
    fs.renameSync(partial, fileOf(deviceId));
  } catch (error) {
    console.warn("[devices] account shelf:", error);
  }
  return true;
}

/** Undefined when the id is not of a device of the account. */
export function accountShelfBooks(libraryId: string): DocumentRecord[] | undefined {
  if (!libraryId.startsWith("account:")) return undefined;
  return shelfOf(libraryId.slice("account:".length))?.books ?? [];
}

/** The books of every device of the account, for a search in all of them. */
export function allAccountBooks(): DocumentRecord[] {
  const files = fs.existsSync(folder()) ? fs.readdirSync(folder()).filter((file) => file.endsWith(".json")) : [];
  return files.flatMap((file) => shelfOf(path.basename(file, ".json"))?.books ?? []);
}

let own: { at: number; tag: string; books: ShelfBook[] } | null = null;

/** The library, as the other devices see it; without the books when they are the ones of `known`. */
export function ownShelf(accepted: ReadonlySet<string>, known: string | null): { tag: string; books: ShelfBook[] | null } {
  if (!own || Date.now() - own.at > OWN_FRESH_MS) {
    let left = MAX_LIST;
    const books = getAllDocuments().flatMap((book): ShelfBook[] => {
      const name = book.fileName || path.basename(book.filePath ?? "");
      if (!book.filePath || !accepted.has(path.extname(book.filePath).toLowerCase())) return [];
      const entry: ShelfBook = {
        key: book.fileHash, name, title: book.title.slice(0, 500), author: (book.author ?? "").slice(0, 300),
        format: path.extname(book.filePath).slice(1).toLowerCase(), size: book.fileSize ?? 0, pages: book.numPages || 0,
        modified: Date.parse(book.importedAt ?? book.createdAt) || 0,
      };
      left -= Buffer.byteLength(JSON.stringify(entry)) + 24;
      return left > 0 ? [entry] : [];
    });
    own = { at: Date.now(), tag: crypto.createHash("sha1").update(JSON.stringify(books)).digest("hex"), books };
  }
  return { tag: own.tag, books: own.tag === known ? null : own.books };
}
