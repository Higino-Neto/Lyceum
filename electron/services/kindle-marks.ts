/** What the reader marked on a Kindle: passages, and the words of its vocabulary builder. */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { getAllDocuments } from "../local-database";
import { deviceMatches, type DeviceBookLike } from "../../src/features/library/model/deviceMatches";
import { cleanHeading, parseClippings, type KindlePassage } from "../../src/features/kindle/clippings";
import type { ImportedNote, NoteSourceInput } from "../../src/core/notes/model";
import { detectLanguage } from "../../src/core/language-learning/languages/detect";
import type { KindleMarks, KindleWord } from "../../src/features/kindle/kindleMarks";
import { copyFileFromVolume, ensureLinuxMtpEreadersMounted } from "./linux-mtp";
import { KINDLE_CLIPPINGS, scanUsbDevices } from "./usb-devices";
import type { DocumentRecord } from "../../src/types/LibraryTypes";

const VOCABULARY = path.join("system", "vocabulary", "vocab.db");

interface MarkedBook {
  title: string;
  author: string | null;
  asin?: string | null;
}

function clippingsOf(root: string): string[] {
  const folder = path.join(root, "documents");
  try {
    return fs.readdirSync(folder).filter((name) => KINDLE_CLIPPINGS.test(name)).map((name) => path.join(folder, name));
  } catch {
    return [];
  }
}

/** The files with the marks on the Kindles plugged in. */
export async function findMarkFiles(): Promise<string[]> {
  await ensureLinuxMtpEreadersMounted();
  return scanUsbDevices()
    .filter((device) => device.kind !== "kobo")
    .flatMap(({ rootPath }) => [...clippingsOf(rootPath), path.join(rootPath, VOCABULARY)])
    .filter((file) => fs.existsSync(file));
}

interface WordRow {
  word: string;
  stem: string | null;
  lang: string | null;
  category: number | null;
  timestamp: number | null;
  usage: string | null;
  title: string | null;
  authors: string | null;
  asin: string | null;
}

/**
 * The device files the words of a book under the language its file declares,
 * and a French book that says it is English fills the English list. The
 * sentences tell which it is.
 */
export function correctLanguages<T extends { language: string; sentence: string; book: MarkedBook }>(rows: T[]): T[] {
  const books = new Map<string, T[]>();
  for (const row of rows) {
    const key = `${row.book.title}|${row.book.author ?? ""}`;
    books.set(key, [...(books.get(key) ?? []), row]);
  }
  const right = new Map<string, string>();
  for (const [key, found] of books) {
    const guess = detectLanguage([...new Set(found.map(({ sentence }) => sentence))].join("\n"));
    if (guess) right.set(key, guess.language);
  }
  return rows.map((row) => ({ ...row, language: right.get(`${row.book.title}|${row.book.author ?? ""}`) ?? row.language }));
}

export type VocabularyRow = Omit<KindleWord, "bookKey" | "bookTitle"> & { book: MarkedBook };

export function readVocabulary(file: string): VocabularyRow[] {
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    const rows = db.prepare<[], WordRow>(`
      SELECT w.word, w.stem, w.lang, w.category, COALESCE(NULLIF(l.timestamp, 0), w.timestamp) AS timestamp, l.usage, b.title, b.authors, b.asin
      FROM LOOKUPS l JOIN WORDS w ON w.id = l.word_key LEFT JOIN BOOK_INFO b ON b.id = l.book_key
      ORDER BY l.timestamp
    `).all();
    return correctLanguages(rows.filter(({ word }) => word?.trim()).map((row) => ({
      word: row.word.trim(),
      // "matte (1)" is the first of the words written so in the dictionary.
      lemma: (row.stem || row.word).replace(/\s*\(\d+\)$/, "").trim(),
      language: (row.lang || "und").split(/[-_]/)[0]!.toLowerCase(),
      sentence: row.usage?.replace(/\s+/g, " ").trim() ?? "",
      learned: row.category === 100,
      addedAt: new Date(row.timestamp || 0).toISOString(),
      book: { ...cleanHeading(row.title?.trim() || "Kindle", row.authors?.trim() || null), asin: row.asin },
    })));
  } finally {
    db.close();
  }
}

const shortHash = (...parts: unknown[]) => crypto.createHash("sha1").update(JSON.stringify(parts)).digest("hex");

/** Each book of the marks, as a source of notes: the one of the library when it has it. */
function sourcesOf(books: MarkedBook[]): (book: MarkedBook) => NoteSourceInput {
  const keyOf = ({ title, author }: MarkedBook) => `kindle:${shortHash(title.toLowerCase(), author?.toLowerCase() ?? "")}`;
  const files = (getAllDocuments() as Array<DocumentRecord & DeviceBookLike>).sort((a, b) => Number(a.fileType === "pdf") - Number(b.fileType === "pdf"));
  const unique = [...new Map(books.map((book) => [keyOf(book), book]))].map(([fileHash, book]) => ({ fileHash, ...book }));
  // The EPUB first, even when another file has the very name the Kindle gives.
  const matches = new Map([...deviceMatches(unique, files), ...deviceMatches(unique, files.filter(({ fileType }) => fileType === "epub"))]);
  return (book) => {
    const key = keyOf(book);
    const file = matches.get(key);
    if (!file) return { key, kind: "book", title: book.title };
    return { key: file.fileHash, kind: "book", title: file.title, fileType: file.fileType === "pdf" ? "pdf" : "epub", filePath: file.filePath };
  };
}

/** The same passage has the same id each time, so it is brought only once. */
export function noteOfPassage(passage: KindlePassage, source: NoteSourceInput, last: number): ImportedNote {
  const place = passage.start ?? passage.page ?? 0;
  return {
    id: `kindle-${shortHash(passage.title, passage.author, passage.text || passage.note, place)}`,
    source,
    body: passage.note,
    tags: ["kindle"],
    createdAt: passage.addedAt ?? undefined,
    bodyAt: passage.notedAt ?? undefined,
    anchors: passage.text ? [{
      sourceKey: source.key,
      locator: { format: "quote", quote: passage.text },
      excerpt: passage.text,
      position: last > 0 ? place / last : 0,
      page: source.fileType === "pdf" ? passage.page : null,
    }] : [],
  };
}

let reading: Promise<{ notes: ImportedNote[]; marks: KindleMarks }> | null = null;

/** Asked twice at once, the device is read once. */
export function readKindleMarks(files: readonly string[]): Promise<{ notes: ImportedNote[]; marks: KindleMarks }> {
  reading ??= readMarks(files).finally(() => { reading = null; });
  return reading;
}

async function readMarks(files: readonly string[]): Promise<{ notes: ImportedNote[]; marks: KindleMarks }> {
  const folder = await fs.promises.mkdtemp(path.join(os.tmpdir(), "lyceum-kindle-"));
  const passages: KindlePassage[] = [];
  const words: VocabularyRow[] = [];
  try {
    for (const [index, file] of files.entries()) {
      // Read from here: the device answers slowly, and its database may not be opened there.
      const copy = path.join(folder, `${index}${path.extname(file)}`);
      await copyFileFromVolume(file, copy);
      if (path.extname(file).toLowerCase() === ".txt") passages.push(...parseClippings(await fs.promises.readFile(copy, "utf8")));
      else words.push(...readVocabulary(copy));
    }
  } finally {
    await fs.promises.rm(folder, { recursive: true, force: true });
  }

  const sourceOf = sourcesOf([...passages, ...words.map(({ book }) => book)]);
  const last = new Map<string, number>();
  for (const { title, start, page } of passages) last.set(title, Math.max(last.get(title) ?? 0, start ?? page ?? 0));
  return {
    notes: passages.map((passage) => noteOfPassage(passage, sourceOf(passage), last.get(passage.title) ?? 0)),
    marks: {
      passages: passages.length,
      words: words.map(({ book, ...word }) => {
        const source = sourceOf(book);
        return { ...word, bookKey: source.key, bookTitle: source.title };
      }),
    },
  };
}
