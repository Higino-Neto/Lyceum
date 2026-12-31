/**
 * Which files are books of the catalog, and of what type: one answer for the
 * scan, the folder watcher, the counts, the import dialog and dropped files.
 */
import path from "node:path";
import { nextEngineInputExtensions, nextEngineInputFormat } from "../../src/lib/lyceum/conversion/nextEngine";
import type { BookFileType } from "./book-file-basics";
import { LIBRARY_PATH, isPathWithin } from "./file-service";

const BOOK_TYPES: Readonly<Record<string, BookFileType>> = {
  ".pdf": "pdf",
  ".epub": "epub",
  ".mobi": "mobi",
  ".azw": "azw",
  ".azw3": "azw3",
  ".azw4": "azw4",
  ".prc": "prc",
  ".kfx": "kfx",
  ".docx": "docx",
  ".fb2": "fb2",
  ".cbz": "cbz",
  ".cbr": "cbr",
};

/**
 * Also what a README, a licence or a saved page is: in a linked folder they are
 * not taken for books. In Lyceum's own folder somebody put them there as such.
 */
const TEXT_TYPES: Readonly<Record<string, BookFileType>> = {
  ".txt": "txt",
  ".html": "html",
  ".htm": "html",
};

function typeOf(fileName: string): { type: BookFileType; text: boolean } | null {
  const name = path.basename(fileName).toLowerCase();
  // Office writes a lock file ("~$name.docx") beside every open document.
  if (name.startsWith("~$") || name.startsWith(".")) return null;
  if (name.endsWith(".fb2.zip")) return { type: "fb2", text: false };
  const extension = path.extname(name);
  const known = BOOK_TYPES[extension];
  if (known) return { type: known, text: false };
  const plain = TEXT_TYPES[extension];
  if (plain) return { type: plain, text: true };
  // ODT, RTF, FBZ, HTMLZ and Markdown need the new engine.
  const engine = nextEngineInputFormat(name);
  return engine ? { type: engine as BookFileType, text: engine === "md" } : null;
}

/** The type of a file somebody chose to add, or null when Lyceum cannot read it. */
export function importableType(fileName: string): BookFileType | null {
  return typeOf(fileName)?.type ?? null;
}

/** The type of a book of the catalog, by its full path, or null for any other file. */
export function catalogType(filePath: string): BookFileType | null {
  const found = typeOf(filePath);
  return found && (!found.text || isPathWithin(LIBRARY_PATH(), filePath)) ? found.type : null;
}

/** Extensions, without the dot, for the dialog that adds books. */
export function importableExtensions(): string[] {
  return [...Object.keys(BOOK_TYPES), ...Object.keys(TEXT_TYPES)].map((extension) => extension.slice(1)).concat(nextEngineInputExtensions());
}

/** What another device of the account may send here: any book, but not a loose page of text. */
export const deviceExtensions = (): string[] => [...new Set(importableExtensions())].filter((extension) => !(`.${extension}` in TEXT_TYPES));

/** The file name without its extension: the title until the book says its own. */
export function titleFromFileName(filePath: string): string {
  const name = path.basename(filePath).replace(/\.fb2\.zip$/i, "");
  return path.basename(name, path.extname(filePath)) || name;
}
