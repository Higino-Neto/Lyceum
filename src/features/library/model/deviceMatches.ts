import { externalBooks, type LibraryFile } from "../../reading-log/externalBooks";
import { authorsCompatible } from "./duplicates";
import { getTitleWithoutExtension } from "./folders";
import { normalizeText } from "./search";

/** Library catalogues put the subtitle after a slash; file names often start or end with the author: "Jorge Luis Borges - Ficciones". */
function withoutAuthor(title: string, author: string | null | undefined): string {
  const names = new Set(normalizeText(author ?? "").split(/[^\p{L}\p{N}]+/u));
  const parts = title.replace(/\s\/\s/g, ": ").split(/\s+[-–—]\s+/);
  const kept = parts.filter((part) => !normalizeText(getTitleWithoutExtension(part)).split(/[^\p{L}\p{N}]+/u).filter(Boolean).every((word) => names.has(word)));
  return parts.length > 1 && kept.length > 0 ? kept.join(" - ") : parts.join(" - ");
}

export interface DeviceBookLike extends LibraryFile {
  asin?: string | null;
  fileName?: string | null;
  fileSize?: number;
  filePath?: string | null;
}

const wordsOf = (title: string) => normalizeText(title.replace(/['’]/g, "")).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const stemOf = (file: DeviceBookLike) => (file.filePath ?? file.fileName ?? file.title).split(/[/\\]/).pop()!.replace(/\.[a-z0-9]{2,5}$/i, "");
/** They say that a number follows, each publisher in its way. */
const VOLUME = new Set(["tome", "vol", "volume", "book", "livro"]);
const LONG_SUBTITLE = 3;
const SAME_WORDS = 0.7;

/** Whether two titles of the same author are one book, told with a subtitle, or in another order. */
function sameWords(left: readonly string[], right: readonly string[]): boolean {
  const numbers = (words: readonly string[]) => words.filter((word) => /\d/.test(word)).sort().join(" ");
  if (numbers(left) !== numbers(right)) return false;
  const [short, long] = left.length <= right.length ? [left, right] : [right, left];
  if (short.length >= 2 && long.length - short.length >= LONG_SUBTITLE && short.every((word, index) => word === long[index])) return true;
  const [a, b] = [short, long].map((words) => new Set(words.filter((word) => !VOLUME.has(word)))) as [Set<string>, Set<string>];
  const shared = [...a].filter((word) => b.has(word)).length;
  return shared >= LONG_SUBTITLE && shared / (a.size + b.size - shared) >= SAME_WORDS;
}

/** For the books that no title is the same as: by the name of the file, or by their words. */
function looseMatch<F extends DeviceBookLike>(book: DeviceBookLike, files: ReadonlyArray<{ file: F; stem: string[]; title: string[] }>): F | null {
  const title = wordsOf(withoutAuthor(book.title, book.author));
  if (title.length < 2) return null;
  const key = title.join(" ");
  const possible = files.filter(({ file }) => authorsCompatible(book.author, file.author));
  const named = possible.find(({ stem }) => stem.join(" ") === key);
  if (named) return named.file;
  return book.author ? possible.find(({ file, title: other }) => file.author && sameWords(title, other))?.file ?? null : null;
}

const nameOf = (file: DeviceBookLike) => (file.fileName && file.fileSize ? `${file.fileName.toLowerCase()}|${file.fileSize}` : null);

/**
 * The library file that is the same book as each book of a device, by the hash
 * of the one on the device: the very same file, the same identifiers, or the
 * same title by the same author, whatever the format and the name of the file.
 */
export function deviceMatches<F extends DeviceBookLike>(deviceBooks: readonly DeviceBookLike[], files: readonly F[]): Map<string, F> {
  const byName = new Map<string, F>();
  const byAsin = new Map<string, F>();
  for (const file of files) {
    const name = nameOf(file);
    if (name) byName.set(name, file);
    if (file.asin) byAsin.set(file.asin, file);
  }
  const found = new Map<string, F>();
  const others: DeviceBookLike[] = [];
  for (const book of deviceBooks) {
    const same = byName.get(nameOf(book) ?? "") ?? (book.asin ? byAsin.get(book.asin) : undefined);
    if (same) found.set(book.fileHash, same);
    else others.push(book);
  }
  const byHash = new Map(files.map((file) => [file.fileHash, file]));
  const looked = externalBooks(
    others.map(({ fileHash, title, author, isbn }) => ({ id: fileHash, title: withoutAuthor(title, author), author, isbn })),
    files.map(({ fileHash, title, author, isbn, fileType }) => ({ fileHash, title: withoutAuthor(title, author), author, isbn, fileType })),
  );
  for (const { book, match } of looked) if (match) found.set(book.id, byHash.get(match.fileHash)!);
  const left = others.filter(({ fileHash }) => !found.has(fileHash));
  if (left.length > 0) {
    const named = files.map((file) => ({ file, stem: wordsOf(stemOf(file)), title: wordsOf(withoutAuthor(file.title, file.author)) }));
    for (const book of left) {
      const match = looseMatch(book, named);
      if (match) found.set(book.fileHash, match);
    }
  }
  return found;
}
