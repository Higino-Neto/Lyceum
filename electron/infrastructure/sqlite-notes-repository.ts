import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import {
  DEFAULT_NOTE_COLOR,
  isNoteColor,
  isNoteLocator,
  orderedNotePair,
  type CreateNoteInput,
  type ImportedNote,
  type Note,
  type NoteAnchor,
  type NoteAnchorInput,
  type NoteLink,
  type NoteSource,
  type NoteSourceInput,
  type NoteSourceSummary,
  type NotesRepository,
  type NotesSnapshot,
  type UpdateNoteInput,
} from "../../src/core/notes/model";
import { clampPosition, normalizeTags, parseWikiLinks } from "../../src/core/notes/notes";
import { ensureNotesSchema } from "./sqlite-schema";

interface NoteRow {
  id: string;
  sourceKey: string | null;
  title: string | null;
  body: string;
  color: string;
  tags: string;
  createdAt: string;
  updatedAt: string;
}

interface AnchorRow {
  id: string;
  noteId: string;
  sourceKey: string;
  locator: string;
  excerpt: string | null;
  position: number;
  page: number | null;
  chapter: string | null;
  createdAt: string;
}

interface SourceRow {
  key: string;
  kind: "book" | "web";
  title: string;
  fileType: string | null;
  filePath: string | null;
  url: string | null;
  updatedAt: string;
}

function parseTags(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((tag): tag is string => typeof tag === "string") : [];
  } catch {
    return [];
  }
}

function toAnchor(row: AnchorRow): NoteAnchor | null {
  let locator: unknown;
  try {
    locator = JSON.parse(row.locator);
  } catch {
    return null;
  }
  if (!isNoteLocator(locator)) return null;
  return {
    id: row.id,
    noteId: row.noteId,
    sourceKey: row.sourceKey,
    locator,
    excerpt: row.excerpt,
    position: row.position,
    page: row.page,
    chapter: row.chapter,
    createdAt: row.createdAt,
  };
}

function toSource(row: SourceRow): NoteSource {
  return {
    key: row.key,
    kind: row.kind,
    title: row.title,
    fileType: row.fileType === "pdf" || row.fileType === "epub" ? row.fileType : null,
    filePath: row.filePath,
    url: row.url,
    updatedAt: row.updatedAt,
  };
}

function cleanTitle(value: string | null | undefined): string | null {
  const title = value?.replace(/\s+/g, " ").trim().slice(0, 300);
  return title || null;
}

function cleanText(value: string | null | undefined, max: number): string | null {
  const text = value?.trim().slice(0, max);
  return text || null;
}

function assertAnchor(input: NoteAnchorInput): NoteAnchorInput {
  if (!input.sourceKey?.trim()) throw new Error("A passage needs a source");
  if (!isNoteLocator(input.locator)) throw new Error("Invalid passage location");
  return input;
}

/** The sources of passages whose book is not in the library. */
const OUTSIDE_LIBRARY = "kindle:";

interface ImportedPassageRow {
  id: string;
  noteId: string;
  excerpt: string;
  deletedAt: string | null;
}

/** What tells a quotation from a passage of the note, with no change to the tables. */
const CITATION_ID = "cite-";
const isCitation = ({ id }: NoteAnchor) => id.startsWith(CITATION_ID);

/** SQLite implementation of the reader notes (the Caderno). */
export function createSqliteNotesRepository(db: Database.Database): NotesRepository {
  ensureNotesSchema(db);

  const statements = {
    notes: db.prepare<[], NoteRow>(
      "SELECT id, sourceKey, title, body, color, tags, createdAt, updatedAt FROM notes WHERE deletedAt IS NULL ORDER BY updatedAt DESC",
    ),
    note: db.prepare<[string], NoteRow>(
      "SELECT id, sourceKey, title, body, color, tags, createdAt, updatedAt FROM notes WHERE id = ? AND deletedAt IS NULL",
    ),
    notesBySource: db.prepare<[string, string], NoteRow>(`
      SELECT id, sourceKey, title, body, color, tags, createdAt, updatedAt FROM notes
      WHERE deletedAt IS NULL AND (sourceKey = ? OR id IN (SELECT noteId FROM note_anchors WHERE sourceKey = ? AND id NOT LIKE 'cite-%'))
      ORDER BY updatedAt DESC
    `),
    anchors: db.prepare<[], AnchorRow>(
      "SELECT a.* FROM note_anchors a JOIN notes n ON n.id = a.noteId WHERE n.deletedAt IS NULL ORDER BY a.position ASC, a.createdAt ASC",
    ),
    anchorsForNote: db.prepare<[string], AnchorRow>(
      "SELECT * FROM note_anchors WHERE noteId = ? ORDER BY sourceKey, position ASC, createdAt ASC",
    ),
    anchor: db.prepare<[string], AnchorRow>("SELECT * FROM note_anchors WHERE id = ?"),
    links: db.prepare<[], NoteLink>(`
      SELECT l.noteAId, l.noteBId, l.createdAt FROM note_links l
      JOIN notes a ON a.id = l.noteAId AND a.deletedAt IS NULL
      JOIN notes b ON b.id = l.noteBId AND b.deletedAt IS NULL
      ORDER BY l.createdAt ASC
    `),
    sources: db.prepare<[], SourceRow & { noteCount: number; lastNoteAt: string | null }>(`
      SELECT s.*,
        (SELECT COUNT(*) FROM notes n WHERE n.deletedAt IS NULL AND (n.sourceKey = s.key OR n.id IN (SELECT noteId FROM note_anchors WHERE sourceKey = s.key AND id NOT LIKE 'cite-%'))) AS noteCount,
        (SELECT MAX(n.updatedAt) FROM notes n WHERE n.deletedAt IS NULL AND (n.sourceKey = s.key OR n.id IN (SELECT noteId FROM note_anchors WHERE sourceKey = s.key AND id NOT LIKE 'cite-%'))) AS lastNoteAt
      FROM note_sources s
    `),
    source: db.prepare<[string], SourceRow>("SELECT * FROM note_sources WHERE key = ?"),
    upsertSource: db.prepare(`
      INSERT INTO note_sources (key, kind, title, fileType, filePath, url, updatedAt)
      VALUES (@key, @kind, @title, @fileType, @filePath, @url, @updatedAt)
      ON CONFLICT(key) DO UPDATE SET
        kind = excluded.kind,
        title = excluded.title,
        fileType = COALESCE(excluded.fileType, note_sources.fileType),
        filePath = COALESCE(excluded.filePath, note_sources.filePath),
        url = COALESCE(excluded.url, note_sources.url),
        updatedAt = excluded.updatedAt
    `),
    insertNote: db.prepare(`
      INSERT INTO notes (id, sourceKey, title, body, color, tags, createdAt, updatedAt)
      VALUES (@id, @sourceKey, @title, @body, @color, @tags, @createdAt, @updatedAt)
    `),
    anyNote: db.prepare<[string], NoteRow & { deletedAt: string | null }>("SELECT * FROM notes WHERE id = ?"),
    importedPassages: db.prepare<[string], ImportedPassageRow>(`
      SELECT a.id, a.noteId, a.excerpt, n.deletedAt FROM note_anchors a JOIN notes n ON n.id = a.noteId
      WHERE a.sourceKey = ? AND n.id LIKE 'kindle-%' AND a.id NOT LIKE 'cite-%' AND a.excerpt IS NOT NULL
    `),
    remarkAnchor: db.prepare<[string, string | null, number, string]>("UPDATE note_anchors SET locator = ?, excerpt = ?, position = ? WHERE id = ?"),
    moveNotes: db.prepare<[string, string]>("UPDATE notes SET sourceKey = ? WHERE sourceKey = ?"),
    moveAnchors: db.prepare<[string, string]>("UPDATE note_anchors SET sourceKey = ? WHERE sourceKey = ?"),
    fillBody: db.prepare<[string, string, string]>("UPDATE notes SET body = ?, updatedAt = ? WHERE id = ?"),
    updateNote: db.prepare(`
      UPDATE notes SET title = @title, body = @body, color = @color, tags = @tags, updatedAt = @updatedAt
      WHERE id = @id AND deletedAt IS NULL
    `),
    touchNote: db.prepare<[string, string]>("UPDATE notes SET updatedAt = ? WHERE id = ?"),
    softDelete: db.prepare<[string, string]>("UPDATE notes SET deletedAt = ? WHERE id = ? AND deletedAt IS NULL"),
    restore: db.prepare<[string, string]>("UPDATE notes SET deletedAt = NULL, updatedAt = ? WHERE id = ?"),
    insertAnchor: db.prepare(`
      INSERT INTO note_anchors (id, noteId, sourceKey, locator, excerpt, position, page, chapter, createdAt)
      VALUES (@id, @noteId, @sourceKey, @locator, @excerpt, @position, @page, @chapter, @createdAt)
    `),
    deleteAnchor: db.prepare<[string]>("DELETE FROM note_anchors WHERE id = ?"),
    insertLink: db.prepare<[string, string, string]>(
      "INSERT OR IGNORE INTO note_links (noteAId, noteBId, createdAt) VALUES (?, ?, ?)",
    ),
    link: db.prepare<[string, string], NoteLink>("SELECT * FROM note_links WHERE noteAId = ? AND noteBId = ?"),
    deleteLink: db.prepare<[string, string]>("DELETE FROM note_links WHERE noteAId = ? AND noteBId = ?"),
    noteIdByTitle: db.prepare<[string, string], { id: string }>(
      "SELECT id FROM notes WHERE deletedAt IS NULL AND id <> ? AND lower(title) = lower(?) ORDER BY updatedAt DESC LIMIT 1",
    ),
  };

  function hydrate(rows: NoteRow[], anchorRows: AnchorRow[]): Note[] {
    const anchorsByNote = new Map<string, NoteAnchor[]>();
    for (const row of anchorRows) {
      const anchor = toAnchor(row);
      if (!anchor) continue;
      const list = anchorsByNote.get(anchor.noteId);
      if (list) list.push(anchor);
      else anchorsByNote.set(anchor.noteId, [anchor]);
    }
    return rows.map((row) => {
      const anchors = anchorsByNote.get(row.id) ?? [];
      return {
        id: row.id,
        sourceKey: row.sourceKey,
        title: row.title,
        body: row.body,
        color: isNoteColor(row.color) ? row.color : DEFAULT_NOTE_COLOR,
        tags: parseTags(row.tags),
        anchors: anchors.filter((anchor) => !isCitation(anchor)),
        citations: anchors.filter(isCitation),
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      };
    });
  }

  function get(id: string): Note | null {
    const row = statements.note.get(id);
    return row ? hydrate([row], statements.anchorsForNote.all(id))[0] ?? null : null;
  }

  function require(id: string): Note {
    const note = get(id);
    if (!note) throw new Error("Note not found");
    return note;
  }

  function upsertSource(input: NoteSourceInput): NoteSource {
    const key = input.key?.trim();
    const title = cleanTitle(input.title);
    if (!key) throw new Error("A source needs a key");
    if (input.kind !== "book" && input.kind !== "web") throw new Error("Invalid source kind");
    statements.upsertSource.run({
      key,
      kind: input.kind,
      title: title ?? key,
      fileType: input.fileType ?? null,
      filePath: input.filePath ?? null,
      url: input.url ?? null,
      updatedAt: new Date().toISOString(),
    });
    return toSource(statements.source.get(key)!);
  }

  function insertAnchor(noteId: string, input: NoteAnchorInput, createdAt: string, prefix = "anchor-"): string {
    const anchor = assertAnchor(input);
    const id = `${prefix}${randomUUID()}`;
    statements.insertAnchor.run({
      id,
      noteId,
      sourceKey: anchor.sourceKey.trim(),
      locator: JSON.stringify(anchor.locator),
      excerpt: cleanText(anchor.excerpt, 20_000),
      position: clampPosition(anchor.position),
      page: anchor.locator.format === "pdf" ? anchor.locator.page : anchor.page ?? null,
      chapter: cleanTitle(anchor.chapter),
      createdAt,
    });
    return id;
  }

  /** `[[Title]]` in a body links to the note with that title (links are only added). */
  function linkBodyTitles(noteId: string, body: string, now: string) {
    for (const title of parseWikiLinks(body)) {
      const target = statements.noteIdByTitle.get(noteId, title);
      if (!target) continue;
      const [a, b] = orderedNotePair(noteId, target.id);
      statements.insertLink.run(a, b, now);
    }
  }

  const create = db.transaction((input: CreateNoteInput): Note => {
    const now = new Date().toISOString();
    const id = input.id ?? `note-${randomUUID()}`;
    const source = input.source ? upsertSource(input.source) : null;
    const color = input.color && isNoteColor(input.color) ? input.color : DEFAULT_NOTE_COLOR;
    const body = (input.body ?? "").slice(0, 200_000);
    statements.insertNote.run({
      id,
      sourceKey: source?.key ?? input.anchors?.[0]?.sourceKey ?? null,
      title: cleanTitle(input.title),
      body,
      color,
      tags: JSON.stringify(normalizeTags(input.tags ?? [])),
      createdAt: now,
      updatedAt: now,
    });
    for (const anchor of input.anchors ?? []) insertAnchor(id, anchor, now);
    linkBodyTitles(id, body, now);
    return require(id);
  });

  /** The device writes a passage again when it is marked longer: the note it became, under its first id. */
  function markedAgain(input: ImportedNote, others: ImportedPassageRow[]): ImportedPassageRow | undefined {
    const text = input.anchors?.[0]?.excerpt?.trim();
    if (!text) return undefined;
    return others.find(({ excerpt }) => excerpt === text) ?? others.find(({ excerpt, deletedAt }) => {
      const [short, long] = excerpt.length < text.length ? [excerpt, text] : [text, excerpt];
      return !deletedAt && short.length >= 20 && long.includes(short);
    });
  }

  const importNotes = db.transaction((notes: ImportedNote[]): number => {
    const now = new Date().toISOString();
    const incoming = new Set(notes.map(({ id }) => id));
    const earlier = new Map<string, ImportedPassageRow[]>();
    let added = 0;
    for (const input of notes) {
      const body = (input.body ?? "").slice(0, 200_000);
      const sourceKey = input.source?.key.trim() ?? null;
      let before = statements.anyNote.get(input.id);
      if (!before && sourceKey) {
        if (!earlier.has(sourceKey)) earlier.set(sourceKey, statements.importedPassages.all(sourceKey).filter(({ noteId }) => !incoming.has(noteId)));
        const again = markedAgain(input, earlier.get(sourceKey)!);
        before = again && statements.anyNote.get(again.noteId);
        const anchor = input.anchors?.[0];
        if (again && !again.deletedAt && anchor && again.excerpt !== anchor.excerpt?.trim()) {
          statements.remarkAnchor.run(JSON.stringify(assertAnchor(anchor).locator), cleanText(anchor.excerpt, 20_000), clampPosition(anchor.position), again.id);
        }
      }
      if (before) {
        // The book came to the library after its passages.
        if (input.source && sourceKey && before.sourceKey?.startsWith(OUTSIDE_LIBRARY) && before.sourceKey !== sourceKey) {
          upsertSource(input.source);
          statements.moveNotes.run(sourceKey, before.sourceKey);
          statements.moveAnchors.run(sourceKey, before.sourceKey);
        }
        if (!body || before.deletedAt || before.body === body) continue;
        // What was written here stays. The text of the device is only taken where
        // nothing was changed, or where an empty note was written on the device since.
        if (before.updatedAt === before.createdAt) statements.fillBody.run(body, before.updatedAt, before.id);
        else if (!before.body && input.bodyAt && input.bodyAt > before.updatedAt) statements.fillBody.run(body, now, before.id);
        continue;
      }
      const source = input.source ? upsertSource(input.source) : null;
      const createdAt = input.createdAt ?? now;
      statements.insertNote.run({
        id: input.id,
        sourceKey: source?.key ?? null,
        title: cleanTitle(input.title),
        body,
        color: input.color && isNoteColor(input.color) ? input.color : DEFAULT_NOTE_COLOR,
        tags: JSON.stringify(normalizeTags(input.tags ?? [])),
        createdAt,
        updatedAt: createdAt,
      });
      for (const anchor of input.anchors ?? []) insertAnchor(input.id, anchor, createdAt);
      added += 1;
    }
    return added;
  });

  const update = db.transaction((id: string, input: UpdateNoteInput): Note => {
    const existing = require(id);
    const now = new Date().toISOString();
    const body = input.body !== undefined ? input.body.slice(0, 200_000) : existing.body;
    statements.updateNote.run({
      id,
      title: input.title !== undefined ? cleanTitle(input.title) : existing.title,
      body,
      color: input.color && isNoteColor(input.color) ? input.color : existing.color,
      tags: JSON.stringify(input.tags !== undefined ? normalizeTags(input.tags) : existing.tags),
      updatedAt: now,
    });
    if (input.body !== undefined) linkBodyTitles(id, body, now);
    return require(id);
  });

  const addAnchor = db.transaction((noteId: string, anchor: NoteAnchorInput, source?: NoteSourceInput | null): Note => {
    require(noteId);
    const now = new Date().toISOString();
    if (source) upsertSource(source);
    insertAnchor(noteId, anchor, now);
    statements.touchNote.run(now, noteId);
    return require(noteId);
  });

  const cite = db.transaction((noteId: string, passage: NoteAnchorInput, source?: NoteSourceInput | null): NoteAnchor => {
    require(noteId);
    if (source) upsertSource(source);
    const id = insertAnchor(noteId, passage, new Date().toISOString(), CITATION_ID);
    return toAnchor(statements.anchor.get(id)!)!;
  });

  const removeAnchor = db.transaction((anchorId: string): Note | null => {
    const anchor = statements.anchor.get(anchorId);
    if (!anchor) return null;
    statements.deleteAnchor.run(anchorId);
    statements.touchNote.run(new Date().toISOString(), anchor.noteId);
    return get(anchor.noteId);
  });

  return {
    snapshot(): NotesSnapshot {
      const sources: NoteSourceSummary[] = statements.sources.all()
        .map((row) => ({ ...toSource(row), noteCount: row.noteCount, lastNoteAt: row.lastNoteAt }))
        .filter((source) => source.noteCount > 0)
        .sort((a, b) => (b.lastNoteAt ?? "").localeCompare(a.lastNoteAt ?? ""));
      return {
        notes: hydrate(statements.notes.all(), statements.anchors.all()),
        links: statements.links.all(),
        sources,
      };
    },
    listBySource(sourceKey) {
      const rows = statements.notesBySource.all(sourceKey, sourceKey);
      const ids = new Set(rows.map((row) => row.id));
      return hydrate(rows, statements.anchors.all().filter((anchor) => ids.has(anchor.noteId)));
    },
    get,
    create,
    importNotes,
    update,
    remove(id) {
      return statements.softDelete.run(new Date().toISOString(), id).changes > 0;
    },
    restore(id) {
      statements.restore.run(new Date().toISOString(), id);
      return get(id);
    },
    addAnchor,
    removeAnchor,
    cite,
    link(noteAId, noteBId) {
      const [a, b] = orderedNotePair(noteAId, noteBId);
      require(a);
      require(b);
      statements.insertLink.run(a, b, new Date().toISOString());
      return statements.link.get(a, b)!;
    },
    unlink(noteAId, noteBId) {
      const [a, b] = orderedNotePair(noteAId, noteBId);
      return statements.deleteLink.run(a, b).changes > 0;
    },
    upsertSource,
  };
}
