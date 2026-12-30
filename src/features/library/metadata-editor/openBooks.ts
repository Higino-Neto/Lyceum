import { bookKeyOf, type LibraryBookRecord } from "../../../core/library/library-books";
import { isMergedGroup } from "../../../lib/readingStatus";
import type { BookWithThumbnail } from "../../../types/LibraryTypes";
import { canBeOwn, FIELDS, type Field, type Options } from "./model";

/** What the editor opens with. */
export interface EditorBooks {
  /** One for each book; or, of a book with many files, the book and then its files. */
  entries: readonly BookWithThumbnail[];
  /** Of a book with many files: what each one has as its own. */
  own?: Readonly<Record<string, { fields: Field[]; cover: boolean }>>;
  /** Nothing is written in the files: books that are being joined. */
  joining?: {
    /** What the files of each one say. */
    options: Readonly<Record<string, Options>>;
    covers: Readonly<Record<string, readonly BookWithThumbnail[]>>;
  };
}

const GENERAL = "general:";
/** The entry of the book itself, next to its files. */
export const isGeneral = (entry: { fileHash: string }) => entry.fileHash.startsWith(GENERAL);
/** The file behind an entry. */
export const fileHashOf = (entry: { fileHash: string }) => (isGeneral(entry) ? entry.fileHash.slice(GENERAL.length) : entry.fileHash);

/** A file with the values of its book. */
function withBook(file: BookWithThumbnail, record: LibraryBookRecord): BookWithThumbnail {
  const thumbnail = record.values.thumbnailPath === file.thumbnailPath ? file.thumbnail : undefined;
  return { ...file, ...record.values, title: record.values.title || file.title, thumbnail } as BookWithThumbnail;
}

/** Files of the same book are edited together; a book with many files opens with all of them. */
export async function openBooks(files: readonly BookWithThumbnail[]): Promise<EditorBooks> {
  const byBook = new Map<string, BookWithThumbnail>();
  for (const file of files) if (!byBook.has(bookKeyOf(file))) byBook.set(bookKeyOf(file), file);
  const books = [...byBook.values()];
  const recordOf = async (file: BookWithThumbnail) => (isMergedGroup(file) ? window.api.getLibraryBook(file.fileHash) : null);
  const [only] = books;
  if (books.length === 1 && only) {
    const record = await recordOf(only);
    if (!record) return { entries: books };
    const members = await window.api.getFilesOfBook(record.id) as BookWithThumbnail[];
    const known = new Map(files.map((file) => [file.fileHash, file]));
    const own = Object.fromEntries(members.map(({ fileHash }) => {
      const detached: readonly string[] = record.detached[fileHash] ?? [];
      const fields = FIELDS.filter((field) => canBeOwn(field) && (detached.includes(field) || (field === "mainSubject" && detached.includes("mainSubjectLabel"))));
      return [fileHash, { fields, cover: detached.includes("thumbnailPath") }];
    }));
    return {
      entries: [{ ...withBook(only, record), fileHash: GENERAL + only.fileHash }, ...members.map((file) => ({ ...file, thumbnail: known.get(file.fileHash)?.thumbnail }))],
      own,
    };
  }
  return { entries: await Promise.all(books.map(async (file) => {
    const record = await recordOf(file);
    return record ? withBook(file, record) : file;
  })) };
}
