/**
 * What the main process needs to know about book files all the time: their
 * types, stored thumbnails and a cheap validity check. No dependencies: the
 * PDF, ZIP and image libraries stay in document-processing.ts, which the
 * workers load and the main process only imports as a fallback.
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { BookFileType } from "../../src/types/LibraryTypes";
import type { EditableBookMetadata } from "../../src/lib/lyceum/metadata/fileMetadata";

export type { BookFileType };

export interface PdfMetadata {
  title?: string;
  author?: string;
  subject?: string;
  keywords?: string;
  creator?: string;
  producer?: string;
  creationDate?: string;
  modificationDate?: string;
}

export interface EpubMetadata {
  title?: string;
  author?: string;
  producer?: string;
  creationDate?: string;
}

/** Every field embedded in the book file, plus the legacy aliases older callers read. */
export type EmbeddedBookMetadata = EditableBookMetadata & {
  /** @deprecated alias of `publisher`. */
  producer?: string;
  /** @deprecated alias of `publishDate`. */
  creationDate?: string;
};

/** Strips the legacy aliases so the result can be stored as a metadata patch. */
export function toStoredMetadata(metadata: EmbeddedBookMetadata): EditableBookMetadata {
  const fields: EmbeddedBookMetadata = { ...metadata };
  delete fields.producer;
  delete fields.creationDate;
  return fields;
}

export const THUMBNAIL_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp"];

const KNOWN_THUMBNAIL_SUFFIXES = ["-thumb.webp", "-thumb.jpg", "-thumb.png", "-1.jpg", "-1.png"];

/** A name for a cover no single file owns. It looks like the ones named by a file: covers are found by that shape. */
export const newThumbnailName = (): string => `${randomBytes(32).toString("hex")}-thumb.webp`;

export function findThumbnailByHash(thumbnailsDir: string, fileHash: string): string | null {
  // Fast path: this runs once per visible cover (thumb:// protocol), so avoid
  // listing a folder that can hold thousands of files.
  for (const suffix of KNOWN_THUMBNAIL_SUFFIXES) {
    const candidate = path.join(thumbnailsDir, `${fileHash}${suffix}`);
    if (fs.existsSync(candidate)) return candidate;
  }

  if (!fs.existsSync(thumbnailsDir)) {
    return null;
  }

  const files = fs.readdirSync(thumbnailsDir);
  const matchingFile = files.find(
    (file) =>
      file.startsWith(`${fileHash}-`) &&
      THUMBNAIL_EXTENSIONS.includes(path.extname(file).toLowerCase()),
  );

  return matchingFile ? path.join(thumbnailsDir, matchingFile) : null;
}

/**
 * Deletes cover thumbnails no record points to any more. Thumbnails are keyed
 * by file hash, so editing a file (new hash), removing a book or a USB cache
 * entry ageing out used to leave the old image behind forever. Recent files
 * are kept so a thumbnail being generated right now is never raced.
 */
export async function pruneOrphanThumbnails(options: {
  thumbnailsDir: string;
  referencedPaths: Iterable<string | null | undefined>;
  minAgeMs?: number;
  now?: number;
}): Promise<{ removed: number; freedBytes: number; kept: number }> {
  const minAgeMs = options.minAgeMs ?? 24 * 60 * 60 * 1000;
  const now = options.now ?? Date.now();
  // Entries are file paths, or "<hash>-*" to keep every thumbnail of a hash.
  const referenced = new Set<string>();
  const referencedHashes = new Set<string>();
  for (const entry of options.referencedPaths) {
    if (!entry) continue;
    if (entry.endsWith("-*")) referencedHashes.add(entry.slice(0, -2));
    else referenced.add(path.basename(entry));
  }

  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(options.thumbnailsDir, { withFileTypes: true });
  } catch {
    return { removed: 0, freedBytes: 0, kept: 0 };
  }

  let removed = 0;
  let freedBytes = 0;
  let kept = 0;
  for (const entry of entries) {
    if (!entry.isFile() || !THUMBNAIL_EXTENSIONS.includes(path.extname(entry.name).toLowerCase())) continue;
    const hashPrefix = entry.name.slice(0, entry.name.indexOf("-"));
    if (referenced.has(entry.name) || (hashPrefix && referencedHashes.has(hashPrefix))) {
      kept += 1;
      continue;
    }
    const filePath = path.join(options.thumbnailsDir, entry.name);
    try {
      const stats = await fs.promises.stat(filePath);
      if (now - stats.mtimeMs < minAgeMs) {
        kept += 1;
        continue;
      }
      await fs.promises.unlink(filePath);
      removed += 1;
      freedBytes += stats.size;
    } catch {
      // Already gone or locked: try again on the next run.
    }
  }
  return { removed, freedBytes, kept };
}

export function isPdfMagicBytesValid(filePath: string): boolean {
  try {
    const fd = fs.openSync(filePath, "r");
    const magic = Buffer.alloc(4);
    fs.readSync(fd, magic, 0, 4, 0);
    fs.closeSync(fd);
    return magic.toString("ascii") === "%PDF";
  } catch {
    return false;
  }
}
