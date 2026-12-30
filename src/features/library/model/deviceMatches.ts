import { externalBooks, type LibraryFile } from "../../reading-log/externalBooks";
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
  return found;
}
