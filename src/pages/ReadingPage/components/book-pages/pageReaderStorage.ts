import { DEFAULT_PAGE_LOOK, normalizePageLook, normalizePaper, type PageLook, type PagePaper } from "../../../../core/page-reader/look";

/** One look for all the books, until 1.28. */
const OLD_LOOK_KEY = "lyceum:page-reader:look";
const BOOK_LOOK_PREFIX = "lyceum:page-reader:book-look:";
const PROFILES_KEY = "lyceum:page-reader:profiles";
const PDF_PAPER_PREFIX = "lyceum:pdf-paper:";
const PDF_DEFAULT_PAPER_KEY = "lyceum:pdf-default-paper";
const BOOK_PREFIX = "lyceum:page-reader:book:";

const PASSAGES_PREFIX = "lyceum:page-reader:passages:";

/** Where a book was left. Kept apart from the EPUB reader's own progress. */
export interface BookPlace {
  /** Null: never opened as pages. */
  place: string | null;
  /** Zoom of the sheet; absent until the book was opened once. */
  scale?: number;
  /** The zoom follows the size of the window. */
  fit?: "width" | "page";
}

function read(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Full or blocked storage: the look and the place last until the book is closed.
  }
}

export interface LookProfile {
  id: string;
  name: string;
  look: PageLook;
}

export interface LookProfiles {
  profiles: LookProfile[];
  /** What a book opens with until its own look is changed; null: as the book is. */
  defaultId: string | null;
}

export function loadProfiles(): LookProfiles {
  const stored = read(PROFILES_KEY) as { profiles?: unknown; defaultId?: unknown } | null;
  const profiles = (Array.isArray(stored?.profiles) ? stored.profiles : []).flatMap((item: Partial<LookProfile> | null) =>
    typeof item?.id === "string" && typeof item.name === "string" ? [{ id: item.id, name: item.name, look: normalizePageLook(item.look) }] : []);
  return { profiles, defaultId: profiles.find(({ id }) => id === stored?.defaultId)?.id ?? null };
}

export function saveProfiles(profiles: LookProfiles): void {
  write(PROFILES_KEY, profiles);
}

/** The books already opened keep the look they were read in. */
function handOutOldLook(): void {
  const old = read(OLD_LOOK_KEY);
  if (!old) return;
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(BOOK_PREFIX)) continue;
    const own = BOOK_LOOK_PREFIX + key.slice(BOOK_PREFIX.length);
    if (localStorage.getItem(own) === null) write(own, old);
  }
  localStorage.removeItem(OLD_LOOK_KEY);
}

export function defaultPageLook(): PageLook {
  const { profiles, defaultId } = loadProfiles();
  return profiles.find(({ id }) => id === defaultId)?.look ?? DEFAULT_PAGE_LOOK;
}

/** Each book has its own look, and starts from the default one. */
export function loadPageLook(fileHash: string): PageLook {
  handOutOldLook();
  const own = read(BOOK_LOOK_PREFIX + fileHash);
  return own ? normalizePageLook(own) : defaultPageLook();
}

/** Null: the book follows the default again. */
export function savePageLook(fileHash: string, look: PageLook | null): void {
  if (look) write(BOOK_LOOK_PREFIX + fileHash, look);
  else localStorage.removeItem(BOOK_LOOK_PREFIX + fileHash);
}

const PAPER_OF_FILE = "file";

/** The colour laid over the pages of a PDF. */
export function loadPdfPaper(fileHash: string): PagePaper {
  return normalizePaper(read(PDF_PAPER_PREFIX + fileHash) ?? read(PDF_DEFAULT_PAPER_KEY));
}

/** Whether the reader chose a paper for this PDF, or for all. */
export function hasPdfPaper(fileHash: string): boolean {
  const paper = read(PDF_PAPER_PREFIX + fileHash) ?? read(PDF_DEFAULT_PAPER_KEY);
  return paper != null && paper !== PAPER_OF_FILE;
}

/** The PDF with the colour its pages have. */
export function keepPdfPaper(fileHash: string): void {
  write(PDF_PAPER_PREFIX + fileHash, PAPER_OF_FILE);
}

export function savePdfPaper(fileHash: string, paper: PagePaper): void {
  write(PDF_PAPER_PREFIX + fileHash, paper);
}

export function loadDefaultPdfPaper(): PagePaper {
  return normalizePaper(read(PDF_DEFAULT_PAPER_KEY));
}

export function saveDefaultPdfPaper(paper: PagePaper): void {
  write(PDF_DEFAULT_PAPER_KEY, paper);
}

export function loadBookPlace(fileHash: string): BookPlace {
  const stored = read(BOOK_PREFIX + fileHash) as Partial<BookPlace> | null;
  return {
    place: typeof stored?.place === "string" ? stored.place : null,
    ...(stored?.fit === "width" || stored?.fit === "page" ? { fit: stored.fit } : {}),
    ...(typeof stored?.scale === "number" && stored.scale > 0 ? { scale: stored.scale } : {}),
  };
}

export function saveBookPlace(fileHash: string, place: BookPlace): void {
  write(BOOK_PREFIX + fileHash, place);
}

/**
 * Places found for passages marked in the EPUB reader, by anchor. Null for one
 * that is not in the text, so it is not looked for each time.
 */
export type FoundPassages = Record<string, string | null>;

export function loadFoundPassages(fileHash: string): FoundPassages {
  const stored = read(PASSAGES_PREFIX + fileHash);
  return typeof stored === "object" && stored !== null ? stored as FoundPassages : {};
}

export function saveFoundPassages(fileHash: string, found: FoundPassages): void {
  write(PASSAGES_PREFIX + fileHash, found);
}

const BORDERLESS_PREFIX = "lyceum:reader-borderless:";

/** Whether the pages of a book go to the edges of the window; null until chosen. */
export function loadBorderless(fileHash: string): boolean | null {
  const stored = read(BORDERLESS_PREFIX + fileHash);
  return typeof stored === "boolean" ? stored : null;
}

export function saveBorderless(fileHash: string, borderless: boolean): void {
  write(BORDERLESS_PREFIX + fileHash, borderless);
}
