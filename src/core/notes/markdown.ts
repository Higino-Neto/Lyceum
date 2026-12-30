import type { Note, NoteAnchor, NoteSource } from "./model";
import { anchorsForSource, citedIn, isHighlightOnly, noteDisplayTitle, sortNotes } from "./notes";

export interface MarkdownLabels {
  untitled: string;
  page: (page: number) => string;
  passages: string;
  highlights: string;
}

function where(anchor: NoteAnchor, labels: MarkdownLabels): string {
  const location = anchor.page ? labels.page(anchor.page) : `${Math.round(anchor.position * 100)}%`;
  return anchor.chapter ? `${location}, ${anchor.chapter}` : location;
}

function quote(text: string): string {
  return text.trim().split("\n").map((line) => `> ${line}`).join("\n");
}

/** The text of a note with its quotations written out where they stand. */
function bodyWithQuotes(note: Note, labels: MarkdownLabels): string {
  const cited = new Map(note.citations.map((passage) => [passage.id, passage]));
  return note.body.trim().split("\n").flatMap((line) => {
    const id = citedIn(line);
    if (id === null) return [line];
    const passage = cited.get(id);
    return passage?.excerpt ? ["", quote(passage.excerpt), `> — ${where(passage, labels)}`, ""] : [];
  }).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * The notes of one source as a Markdown document (Obsidian friendly):
 * written notes as sections with their passages quoted, then the bare
 * highlights in reading order. `[[links]]` are kept as typed.
 */
export function notesToMarkdown(source: Pick<NoteSource, "key" | "title" | "url"> | null, notes: Note[], labels: MarkdownLabels): string {
  const key = source?.key ?? null;
  const ordered = sortNotes(notes, key ? "text" : "recent", key);
  const written = ordered.filter((note) => !isHighlightOnly(note));
  const highlights = ordered.filter(isHighlightOnly);
  const lines: string[] = [`# ${source?.title ?? labels.untitled}`, ""];
  if (source?.url) lines.push(`<${source.url}>`, "");

  for (const note of written) {
    lines.push(`## ${note.title?.trim() || noteDisplayTitle(note, 80) || labels.untitled}`, "");
    if (note.tags.length) lines.push(note.tags.map((tag) => `#${tag}`).join(" "), "");
    const body = bodyWithQuotes(note, labels);
    if (body) lines.push(body, "");
    const anchors = key ? anchorsForSource(note, key) : note.anchors;
    for (const anchor of anchors) {
      if (anchor.excerpt) lines.push(quote(anchor.excerpt));
      lines.push(`> — ${where(anchor, labels)}`, "");
    }
  }

  if (highlights.length) {
    lines.push(`## ${labels.highlights}`, "");
    for (const note of highlights) {
      const anchors = key ? anchorsForSource(note, key) : note.anchors;
      for (const anchor of anchors) {
        if (!anchor.excerpt) continue;
        lines.push(`- “${anchor.excerpt.trim().replace(/\s+/g, " ")}” (${where(anchor, labels)})`);
      }
    }
    lines.push("");
  }

  return `${lines.join("\n").trimEnd()}\n`;
}
