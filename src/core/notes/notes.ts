import type { Note, NoteAnchor, NoteColor, NoteLink } from "./model";

const WIKI_LINK = /\[\[([^[\]\n|]{1,200})(?:\|[^[\]\n]{0,200})?\]\]/g;

/** `[[Title]]` and `[[Title|label]]` targets in a note body, deduplicated. */
export function parseWikiLinks(body: string): string[] {
  const seen = new Map<string, string>();
  for (const match of body.matchAll(WIKI_LINK)) {
    const title = (match[1] ?? "").replace(/\s+/g, " ").trim();
    if (title && !seen.has(title.toLowerCase())) seen.set(title.toLowerCase(), title);
  }
  return [...seen.values()];
}

const CITATION = /^\{\{cite:([\w-]{1,80})\}\}$/;

/** The line that stands for a quoted passage in the text of a note. */
export function citationLine(id: string): string {
  return `{{cite:${id}}}`;
}

/** The passage a line of text stands for, if it is a quotation. */
export function citedIn(line: string): string | null {
  return CITATION.exec(line.trim())?.[1] ?? null;
}

const quoteOf = ({ excerpt }: Pick<NoteAnchor, "excerpt">) => `> “${(excerpt ?? "").replace(/\s+/g, " ").trim()}”`;

/** A body for a plain text field: each quotation as its passage instead of its line. */
export function withQuotesShown(body: string, citations: readonly NoteAnchor[]): string {
  if (citations.length === 0) return body;
  const passages = new Map(citations.filter(({ excerpt }) => excerpt?.trim()).map((passage) => [passage.id, passage]));
  return body.split("\n").map((line) => {
    const passage = passages.get(citedIn(line) ?? "");
    return passage ? quoteOf(passage) : line;
  }).join("\n");
}

/** Back from the text field: the passages left as they were are quotations again. */
export function withQuotesKept(text: string, citations: readonly NoteAnchor[]): string {
  if (citations.length === 0) return text;
  const left = citations.filter(({ excerpt }) => excerpt?.trim());
  return text.split("\n").map((line) => {
    const at = left.findIndex((passage) => quoteOf(passage) === line.trim());
    return at < 0 ? line : citationLine(left.splice(at, 1)[0]!.id);
  }).join("\n");
}

/** A body without its quotations: only what the reader wrote. */
export function writtenText(body: string): string {
  return body.split("\n").filter((line) => citedIn(line) === null).join("\n");
}

/** The first meaningful line of markdown, without markup. */
function firstLine(markdown: string): string {
  for (const raw of writtenText(markdown).split("\n")) {
    const line = raw
      .replace(/^\s{0,3}(?:#{1,6}\s+|[-*+]\s+|>\s?|\d+[.)]\s+)/, "")
      .replace(WIKI_LINK, (_, title: string) => title)
      .replace(/[*_`~]/g, "")
      .trim();
    if (line) return line;
  }
  return "";
}

/** What a note is called in lists: its title, its first line, or the passage it marks. */
export function noteDisplayTitle(note: Pick<Note, "title" | "body" | "anchors"> & Partial<Pick<Note, "citations">>, maxLength = 120): string {
  const text = note.title?.trim() || firstLine(note.body) || [...note.anchors, ...(note.citations ?? [])].find((anchor) => anchor.excerpt)?.excerpt?.trim() || "";
  const clean = text.replace(/\s+/g, " ");
  return clean.length > maxLength ? `${clean.slice(0, maxLength - 1).trimEnd()}…` : clean;
}

/** A highlight with nothing written about it. */
export function isHighlightOnly(note: Pick<Note, "title" | "body">): boolean {
  return !note.title?.trim() && !note.body.trim();
}

export function anchorsForSource(note: Note, sourceKey: string): NoteAnchor[] {
  return note.anchors.filter((anchor) => anchor.sourceKey === sourceKey);
}

/** Where a note first appears in a source (for ordering in reading order). */
export function firstPositionIn(note: Note, sourceKey: string): number {
  const positions = anchorsForSource(note, sourceKey).map((anchor) => anchor.position);
  return positions.length > 0 ? Math.min(...positions) : Number.POSITIVE_INFINITY;
}

/** Notes that belong to a source: started from it or citing it. */
export function notesForSource(notes: Note[], sourceKey: string): Note[] {
  return notes.filter((note) => note.sourceKey === sourceKey || note.anchors.some((anchor) => anchor.sourceKey === sourceKey));
}

export type NoteOrder = "text" | "recent";

export function sortNotes(notes: Note[], order: NoteOrder, sourceKey?: string | null): Note[] {
  const copy = [...notes];
  if (order === "recent" || !sourceKey) {
    return copy.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.createdAt.localeCompare(a.createdAt));
  }
  return copy.sort((a, b) => firstPositionIn(a, sourceKey) - firstPositionIn(b, sourceKey) || a.createdAt.localeCompare(b.createdAt));
}

export interface NoteFilter {
  query?: string;
  colors?: NoteColor[];
  tag?: string | null;
  kind?: "all" | "written" | "highlights";
}

function normalizeSearch(text: string): string {
  return text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

export function matchesFilter(note: Note, filter: NoteFilter): boolean {
  if (filter.colors?.length && !filter.colors.includes(note.color)) return false;
  if (filter.tag && !note.tags.includes(filter.tag)) return false;
  if (filter.kind === "written" && isHighlightOnly(note)) return false;
  if (filter.kind === "highlights" && !isHighlightOnly(note)) return false;
  const query = filter.query?.trim();
  if (!query) return true;
  const haystack = normalizeSearch([
    note.title ?? "",
    writtenText(note.body),
    note.tags.join(" "),
    ...[...note.anchors, ...note.citations].map((anchor) => `${anchor.excerpt ?? ""} ${anchor.chapter ?? ""}`),
  ].join("\n"));
  return normalizeSearch(query).split(/\s+/).every((term) => haystack.includes(term));
}

export function filterNotes(notes: Note[], filter: NoteFilter): Note[] {
  return notes.filter((note) => matchesFilter(note, filter));
}

export interface NoteSection {
  key: string;
  /** Chapter title, or null for passages without one. */
  chapter: string | null;
  notes: Note[];
}

/**
 * Groups notes of one source by the chapter of their first passage, keeping
 * reading order. Consecutive notes of the same chapter share a section.
 */
export function groupByChapter(notes: Note[], sourceKey: string): NoteSection[] {
  const sections: NoteSection[] = [];
  for (const note of sortNotes(notes, "text", sourceKey)) {
    const anchors = anchorsForSource(note, sourceKey).sort((a, b) => a.position - b.position);
    const chapter = anchors[0]?.chapter ?? null;
    const last = sections[sections.length - 1];
    if (last && last.chapter === chapter) last.notes.push(note);
    else sections.push({ key: `${sections.length}:${chapter ?? ""}`, chapter, notes: [note] });
  }
  return sections;
}

export interface MapMark {
  noteId: string;
  anchorId: string;
  position: number;
  color: NoteColor;
  written: boolean;
}

/** Every passage of a source as a mark on a 0..1 line (the source map). */
export function sourceMarks(notes: Note[], sourceKey: string): MapMark[] {
  return notes.flatMap((note) => anchorsForSource(note, sourceKey).map((anchor) => ({
    noteId: note.id,
    anchorId: anchor.id,
    position: Math.min(1, Math.max(0, anchor.position)),
    color: note.color,
    written: !isHighlightOnly(note),
  }))).sort((a, b) => a.position - b.position);
}

/** How many passages fall in each of `buckets` equal slices of a source. */
export function densityBuckets(marks: Pick<MapMark, "position">[], buckets: number): number[] {
  const counts = new Array<number>(Math.max(1, buckets)).fill(0);
  for (const mark of marks) {
    const index = Math.min(counts.length - 1, Math.floor(mark.position * counts.length));
    counts[index] = (counts[index] ?? 0) + 1;
  }
  return counts;
}

/** Notes linked to `noteId`, both ways. */
export function linkedNoteIds(links: NoteLink[], noteId: string): string[] {
  return links.flatMap((link) => (link.noteAId === noteId ? [link.noteBId] : link.noteBId === noteId ? [link.noteAId] : []));
}

/** All tags in use, most used first. */
export function tagCounts(notes: Note[]): Array<{ tag: string; count: number }> {
  const counts = new Map<string, number>();
  for (const note of notes) for (const tag of note.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  return [...counts.entries()].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

/** Normalizes user-typed tags: trimmed, no leading `#`, unique, lower case. */
export function normalizeTags(tags: string[]): string[] {
  const seen = new Set<string>();
  for (const raw of tags) {
    const tag = raw.trim().replace(/^#+/, "").trim().replace(/\s+/g, "-").toLowerCase().slice(0, 48);
    if (tag) seen.add(tag);
  }
  return [...seen].slice(0, 32);
}

/** Clamps a fraction to 0..1, treating garbage as the start. */
export function clampPosition(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

/** Position of a PDF passage in the book from its page and vertical offset. */
export function pdfPosition(page: number, top: number, totalPages: number): number {
  if (!totalPages || totalPages < 1) return 0;
  return clampPosition((page - 1 + clampPosition(top)) / totalPages);
}
