import type { Note, NoteAnchor } from "./model";
import { anchorsForSource, groupByChapter, isHighlightOnly, writtenText } from "./notes";

/** Where the notes of no book go. */
export const LOOSE_NOTES = "loose";

/** A bare passage, a passage somebody wrote about, or a note written on its own. */
export type WallNoteKind = "passage" | "annotated" | "written";

export function wallNoteKind(note: Note): WallNoteKind {
  if (note.anchors.length === 0) return "written";
  return isHighlightOnly(note) ? "passage" : "annotated";
}

/** A long note of its own takes the room of two. Nothing else changes size. */
export function isWideNote(note: Note): boolean {
  return wallNoteKind(note) === "written" && plainPreview(note.body).length > 200;
}

/** What was written, without the marks of Markdown, one paragraph a line. */
export function plainPreview(body: string): string {
  return writtenText(body)
    .replace(/\[\[([^[\]\n|]+)(?:\|([^[\]\n]*))?\]\]/g, (_, title: string, label?: string) => label || title)
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s?)/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "• ")
    .replace(/(\*\*|__|~~|`)(.+?)\1/g, "$2")
    .replace(/(^|[^\w*])[*_]([^*_\n]+)[*_](?=[^\w*]|$)/g, "$1$2")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}

export interface WallSection {
  key: string;
  /** Chapters in it: more than one when each has only a passage or two. Empty for passages of no chapter. */
  chapters: string[];
  /** Notes about the whole book. */
  about: boolean;
  notes: Note[];
}

/** Neighbouring chapters share a title while they fit in a row together. */
const SMALL_CHAPTER = 2;
const SHARED_ROW = 4;

/**
 * The notes of one book as they hang on the wall: what was written about it
 * and then its passages in reading order, by chapter. Neither the date nor the
 * colour of a note moves it, so it is always found in the same place.
 */
export function wallSections(notes: Note[], sourceKey: string): WallSection[] {
  const about = notes.filter((note) => anchorsForSource(note, sourceKey).length === 0)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const placed = notes.filter((note) => anchorsForSource(note, sourceKey).length > 0);

  const chapters: { chapter: string | null; notes: Note[] }[] = [];
  for (const { chapter, notes: found } of groupByChapter(placed, sourceKey)) {
    const last = chapters.at(-1);
    // A passage of no known chapter is in the one it comes after.
    if (last && (chapter === null || chapter === last.chapter)) last.notes.push(...found);
    else chapters.push({ chapter, notes: [...found] });
  }

  const sections: WallSection[] = about.length > 0 ? [{ key: "about", chapters: [], about: true, notes: about }] : [];
  for (const { chapter, notes: found } of chapters) {
    const last = sections.at(-1);
    const shares = chapter !== null && last && last.chapters.length > 0 && found.length <= SMALL_CHAPTER &&
      last.notes.length + found.length <= SHARED_ROW && last.notes.length <= SMALL_CHAPTER * last.chapters.length;
    if (shares) {
      last.chapters.push(chapter);
      last.notes.push(...found);
    } else {
      sections.push({ key: `${sections.length}:${chapter ?? ""}`, chapters: chapter === null ? [] : [chapter], about: false, notes: found });
    }
  }
  return sections;
}

export interface WallBook {
  /** The source, or `LOOSE_NOTES`. */
  key: string;
  notes: Note[];
}

/** Every note under the book it belongs to, the books written in last first. */
export function wallBooks(notes: Note[]): WallBook[] {
  const books = new Map<string, Note[]>();
  for (const note of notes) {
    const key = note.sourceKey ?? note.anchors[0]?.sourceKey ?? LOOSE_NOTES;
    const found = books.get(key);
    if (found) found.push(note);
    else books.set(key, [note]);
  }
  const lastEdit = (list: Note[]) => list.reduce((last, { updatedAt }) => (updatedAt > last ? updatedAt : last), "");
  return [...books].map(([key, list]) => ({ key, last: lastEdit(list), notes: list }))
    .sort((a, b) => b.last.localeCompare(a.last))
    .map(({ key, notes: list }) => ({ key, notes: key === LOOSE_NOTES ? newestFirst(list) : wallSections(list, key).flatMap((section) => section.notes) }));
}

export function newestFirst(notes: Note[]): Note[] {
  return [...notes].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** The passage a note shows: the first one in this book, or the first of all. */
export function shownPassage(note: Note, sourceKey: string | null): NoteAnchor | undefined {
  const here = sourceKey ? anchorsForSource(note, sourceKey) : [];
  return (here.length > 0 ? here : [...note.anchors]).sort((a, b) => a.position - b.position)[0];
}

const fold = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** A long text from a little before what was found, so that it shows in the first `room` letters. */
export function fromMatch(text: string, query: string, room: number): string {
  if (!query.trim()) return text;
  const pieces = searchPieces(text, query);
  const at = pieces[0]?.found ? 0 : pieces.length > 1 ? pieces[0]!.text.length : 0;
  if (at < room) return text;
  const start = text.lastIndexOf(" ", at - Math.round(room / 3));
  return `…${text.slice(start + 1)}`;
}

/** A text in pieces, telling the ones a search found, whatever their accents and case. */
export function searchPieces(text: string, query: string): { text: string; found: boolean }[] {
  const terms = fold(query).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [{ text, found: false }];
  const letters = [...text];
  // Folding can change how many letters there are: keep which one each came from.
  const from: number[] = [];
  let folded = "";
  letters.forEach((letter, index) => {
    const plain = fold(letter);
    for (let i = 0; i < plain.length; i += 1) from.push(index);
    folded += plain;
  });
  const found = new Array<boolean>(letters.length).fill(false);
  for (const term of terms) {
    for (let at = folded.indexOf(term); at >= 0; at = folded.indexOf(term, at + term.length)) {
      for (let index = from[at]!; index <= from[at + term.length - 1]!; index += 1) found[index] = true;
    }
  }
  const pieces: { text: string; found: boolean }[] = [];
  letters.forEach((letter, index) => {
    const last = pieces.at(-1);
    if (last && last.found === found[index]) last.text += letter;
    else pieces.push({ text: letter, found: found[index]! });
  });
  return pieces;
}

/**
 * Where a note hangs in a wall this many notes wide, counted from 0: the notes
 * fill it from the start and each goes in the first gap it fits, as the grid of
 * the page does. An open note keeps that place and the others go around it.
 */
export function wallSpot(widths: number[], index: number, columns: number): { row: number; column: number } {
  const taken = new Set<number>();
  for (let current = 0; current <= index; current += 1) {
    const width = Math.min(columns, widths[current] ?? 1);
    for (let cell = 0; ; cell += 1) {
      const column = cell % columns;
      if (column + width > columns) continue;
      const cells = Array.from({ length: width }, (_, offset) => cell + offset);
      if (cells.some((one) => taken.has(one))) continue;
      if (current === index) return { row: Math.floor(cell / columns), column };
      cells.forEach((one) => taken.add(one));
      break;
    }
  }
  return { row: 0, column: 0 };
}
