/**
 * Reader notes: what a reader wrote (or just highlighted) about what they read.
 *
 * A note lives on its own and points at the passages it came from through
 * anchors. One note may cite several passages (a concept gathered across a
 * book), one passage only (a classic highlight with a comment) or none at all
 * (a loose thought about a source). A highlight without text is a note too.
 */

export const NOTE_COLORS = ["yellow", "green", "blue", "pink", "purple"] as const;
/** The colours to choose from, or "none" for a passage nobody coloured. */
export type NoteColor = (typeof NOTE_COLORS)[number] | "none";
export const DEFAULT_NOTE_COLOR: NoteColor = "yellow";

export type NoteSourceKind = "book" | "web";
export type NoteSourceFileType = "pdf" | "epub";

/** What a note was taken from: a library/local book or a web article. */
export interface NoteSource {
  /** `fileHash` for books, the `web:` location key for articles. */
  key: string;
  kind: NoteSourceKind;
  title: string;
  fileType: NoteSourceFileType | null;
  filePath: string | null;
  url: string | null;
  updatedAt: string;
}

/** A rectangle on a PDF page, as fractions (0..1) of the page box. */
export interface NoteRect {
  page: number;
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Where a passage is, in the vocabulary of each reader:
 * - `pdf`: a page and the selection rectangles on it;
 * - `epub`: an EPUB CFI range;
 * - `web`: a W3C-style text quote selector over the article text.
 */
export type NoteLocator =
  | { format: "pdf"; page: number; rects: NoteRect[] }
  | { format: "epub"; cfi: string; href?: string }
  /** Books read as pages: "chapter:letters" of the line where the excerpt begins, the same in any look. */
  | { format: "text"; place: string }
  /** Known only by its words: marked on a device that counts pages its own way. */
  | { format: "quote"; quote: string }
  | { format: "web"; quote: string; prefix: string; suffix: string; start?: number };

export interface NoteAnchor {
  id: string;
  noteId: string;
  sourceKey: string;
  locator: NoteLocator;
  /** The quoted passage, when there was a text selection. */
  excerpt: string | null;
  /** Where the passage sits in the whole source, 0..1 (used by the maps). */
  position: number;
  /** One-based page for PDFs, null elsewhere. */
  page: number | null;
  /** Chapter or section title when the reader knew it. */
  chapter: string | null;
  createdAt: string;
}

export interface Note {
  id: string;
  /** The source the note was started from; null for loose notes. */
  sourceKey: string | null;
  title: string | null;
  /** Markdown; `[[Title]]` links to another note. */
  body: string;
  color: NoteColor;
  tags: string[];
  anchors: NoteAnchor[];
  /**
   * Passages quoted inside the text, where a `{{cite:id}}` line stands for each.
   * They are copies: they neither mark the book nor place the note in it.
   */
  citations: NoteAnchor[];
  createdAt: string;
  updatedAt: string;
}

/** An undirected connection between two notes (ids ordered: a < b). */
export interface NoteLink {
  noteAId: string;
  noteBId: string;
  createdAt: string;
}

export interface NoteSourceSummary extends NoteSource {
  noteCount: number;
  lastNoteAt: string | null;
}

export interface NotesSnapshot {
  notes: Note[];
  links: NoteLink[];
  sources: NoteSourceSummary[];
}

export interface NoteSourceInput {
  key: string;
  kind: NoteSourceKind;
  title: string;
  fileType?: NoteSourceFileType | null;
  filePath?: string | null;
  url?: string | null;
}

export interface NoteAnchorInput {
  sourceKey: string;
  locator: NoteLocator;
  excerpt?: string | null;
  position: number;
  page?: number | null;
  chapter?: string | null;
}

export interface CreateNoteInput {
  /** Given by who starts writing before the note is saved. */
  id?: string;
  source?: NoteSourceInput | null;
  title?: string | null;
  body?: string;
  color?: NoteColor;
  tags?: string[];
  anchors?: NoteAnchorInput[];
}

/** A note made elsewhere, which keeps its id so it comes only once. */
export interface ImportedNote extends CreateNoteInput {
  id: string;
  createdAt?: string;
  /** When its text was written on the device. */
  bodyAt?: string;
}

export interface UpdateNoteInput {
  title?: string | null;
  body?: string;
  color?: NoteColor;
  tags?: string[];
}

export interface NotesRepository {
  snapshot(): NotesSnapshot;
  listBySource(sourceKey: string): Note[];
  get(id: string): Note | null;
  create(input: CreateNoteInput): Note;
  /** Adds the notes that never came before, even if deleted since, and keeps what was written here; says how many were added. */
  importNotes(notes: ImportedNote[]): number;
  update(id: string, input: UpdateNoteInput): Note;
  /** Soft delete: the note disappears but can be restored. */
  remove(id: string): boolean;
  restore(id: string): Note | null;
  addAnchor(noteId: string, anchor: NoteAnchorInput, source?: NoteSourceInput | null): Note;
  removeAnchor(anchorId: string): Note | null;
  /** Copies a passage into a note, to be quoted in its text. */
  cite(noteId: string, passage: NoteAnchorInput, source?: NoteSourceInput | null): NoteAnchor;
  link(noteAId: string, noteBId: string): NoteLink;
  unlink(noteAId: string, noteBId: string): boolean;
  upsertSource(source: NoteSourceInput): NoteSource;
}

/** Ids given by the app itself, never by an import. */
export function isNewNoteId(value: unknown): value is string {
  return typeof value === "string" && /^note-[0-9a-f-]{36}$/.test(value);
}

export function isNoteColor(value: unknown): value is NoteColor {
  return value === "none" || (typeof value === "string" && (NOTE_COLORS as readonly string[]).includes(value));
}

function isFraction(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= -0.01 && value <= 1.01;
}

export function isNoteRect(value: unknown): value is NoteRect {
  if (!value || typeof value !== "object") return false;
  const rect = value as NoteRect;
  return Number.isInteger(rect.page) && rect.page > 0 &&
    isFraction(rect.left) && isFraction(rect.top) && isFraction(rect.width) && isFraction(rect.height);
}

export function isNoteLocator(value: unknown): value is NoteLocator {
  if (!value || typeof value !== "object") return false;
  const locator = value as NoteLocator;
  if (locator.format === "pdf") {
    return Number.isInteger(locator.page) && locator.page > 0 &&
      Array.isArray(locator.rects) && locator.rects.length <= 512 && locator.rects.every(isNoteRect);
  }
  if (locator.format === "epub") {
    return typeof locator.cfi === "string" && locator.cfi.startsWith("epubcfi(") && locator.cfi.length < 4096 &&
      (locator.href === undefined || typeof locator.href === "string");
  }
  if (locator.format === "text") {
    return typeof locator.place === "string" && /^\d{1,7}:\d{1,10}$/.test(locator.place);
  }
  if (locator.format === "quote") {
    return typeof locator.quote === "string" && locator.quote.trim().length > 0 && locator.quote.length <= 20_000;
  }
  if (locator.format === "web") {
    return typeof locator.quote === "string" && locator.quote.trim().length > 0 && locator.quote.length <= 20_000 &&
      typeof locator.prefix === "string" && typeof locator.suffix === "string" &&
      (locator.start === undefined || (Number.isInteger(locator.start) && locator.start >= 0));
  }
  return false;
}

/** Orders a pair of note ids the way links are stored. */
export function orderedNotePair(first: string, second: string): [string, string] {
  if (!first || !second) throw new Error("A link needs two notes");
  if (first === second) throw new Error("A note cannot link to itself");
  return first < second ? [first, second] : [second, first];
}
