import type { IpcMain } from "electron";
import {
  isNewNoteId,
  isNoteColor,
  isNoteLocator,
  type CreateNoteInput,
  type ImportedNote,
  type NoteAnchorInput,
  type NoteSourceInput,
  type NotesRepository,
  type UpdateNoteInput,
} from "../../src/core/notes/model";
import type { KindleMarks } from "../../src/features/kindle/kindleMarks";
import { IpcValidationError, nonEmptyString, record } from "../ipc/validation";

export interface NotesHandlerDependencies {
  repository: NotesRepository;
  /** Tells every window that notes changed (they refetch). */
  onChanged?(): void;
  /**
   * The marks of the Kindle plugged in or, without one, of the files chosen;
   * null when none is.
   */
  readKindleMarks?(): Promise<{ notes: ImportedNote[]; marks: KindleMarks } | null>;
  /** Asks where to save a text file and writes it; resolves to the path or null when cancelled. */
  saveTextFile?(defaultName: string, content: string): Promise<string | null>;
}

const MAX_BODY = 200_000;

function id(value: unknown, field = "id"): string {
  return nonEmptyString(value, field, 200);
}

function optionalString(value: unknown, field: string, max: number): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") throw new IpcValidationError(field, "must be a string");
  if (value.length > max) throw new IpcValidationError(field, `must contain at most ${max} characters`);
  return value;
}

function fraction(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new IpcValidationError(field, "must be a finite number");
  return Math.min(1, Math.max(0, value));
}

function tags(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 64) throw new IpcValidationError("tags", "must be an array with at most 64 items");
  return value.map((tag, index) => {
    if (typeof tag !== "string" || tag.length > 64) throw new IpcValidationError(`tags[${index}]`, "must be a short string");
    return tag;
  });
}

export function parseSourceInput(raw: unknown): NoteSourceInput {
  const value = record(raw, "source");
  if (value.kind !== "book" && value.kind !== "web") throw new IpcValidationError("source.kind", "must be book or web");
  const rawFileType = value.fileType === undefined || value.fileType === null ? null : value.fileType;
  if (rawFileType !== null && rawFileType !== "pdf" && rawFileType !== "epub") throw new IpcValidationError("source.fileType", "must be pdf or epub");
  const fileType = rawFileType as NoteSourceInput["fileType"];
  const url = optionalString(value.url, "source.url", 4096) ?? null;
  if (url && !/^https?:\/\//i.test(url)) throw new IpcValidationError("source.url", "must be an http(s) URL");
  return {
    key: nonEmptyString(value.key, "source.key", 600),
    kind: value.kind,
    title: nonEmptyString(value.title, "source.title", 1000),
    fileType,
    filePath: optionalString(value.filePath, "source.filePath", 4096) ?? null,
    url,
  };
}

export function parseAnchorInput(raw: unknown): NoteAnchorInput {
  const value = record(raw, "anchor");
  if (!isNoteLocator(value.locator)) throw new IpcValidationError("anchor.locator", "is not a valid passage location");
  const page = value.page === undefined || value.page === null ? null : value.page;
  if (page !== null && (!Number.isInteger(page) || (page as number) < 1)) throw new IpcValidationError("anchor.page", "must be a positive integer");
  return {
    sourceKey: nonEmptyString(value.sourceKey, "anchor.sourceKey", 600),
    locator: value.locator,
    excerpt: optionalString(value.excerpt, "anchor.excerpt", 20_000) ?? null,
    position: fraction(value.position, "anchor.position"),
    page: page as number | null,
    chapter: optionalString(value.chapter, "anchor.chapter", 500) ?? null,
  };
}

export function parseCreateInput(raw: unknown): CreateNoteInput {
  const value = record(raw, "input");
  if (value.color !== undefined && !isNoteColor(value.color)) throw new IpcValidationError("color", "is not a note colour");
  if (value.id !== undefined && !isNewNoteId(value.id)) throw new IpcValidationError("id", "is not an id for a new note");
  if (value.anchors !== undefined && (!Array.isArray(value.anchors) || value.anchors.length > 64)) {
    throw new IpcValidationError("anchors", "must be an array with at most 64 items");
  }
  return {
    id: value.id as string | undefined,
    source: value.source === undefined || value.source === null ? null : parseSourceInput(value.source),
    title: optionalString(value.title, "title", 1000),
    body: optionalString(value.body, "body", MAX_BODY) ?? "",
    color: value.color as CreateNoteInput["color"],
    tags: tags(value.tags),
    anchors: ((value.anchors as unknown[] | undefined) ?? []).map(parseAnchorInput),
  };
}

export function parseUpdateInput(raw: unknown): UpdateNoteInput {
  const value = record(raw, "input");
  if (value.color !== undefined && !isNoteColor(value.color)) throw new IpcValidationError("color", "is not a note colour");
  const body = optionalString(value.body, "body", MAX_BODY);
  return {
    title: optionalString(value.title, "title", 1000),
    body: body === null ? "" : body,
    color: value.color as UpdateNoteInput["color"],
    tags: tags(value.tags),
  };
}

function fail(error: unknown) {
  return { success: false as const, error: error instanceof Error ? error.message : String(error) };
}

export function registerNotesHandlers(ipcMain: IpcMain, dependencies: NotesHandlerDependencies) {
  const { repository } = dependencies;
  /** Runs a mutation and notifies every window. */
  const mutate = <T>(run: () => T) => {
    try {
      const payload = run();
      dependencies.onChanged?.();
      return { success: true as const, payload };
    } catch (error) {
      return fail(error);
    }
  };

  ipcMain.handle("notes:snapshot", () => {
    try {
      return { success: true as const, payload: repository.snapshot() };
    } catch (error) {
      return fail(error);
    }
  });
  ipcMain.handle("notes:create", (_, raw: unknown) => mutate(() => repository.create(parseCreateInput(raw))));
  ipcMain.handle("notes:import-kindle", async () => {
    try {
      const read = await dependencies.readKindleMarks?.();
      if (!read) return { success: true as const, payload: null };
      const added = repository.importNotes(read.notes);
      if (added > 0) dependencies.onChanged?.();
      return { success: true as const, payload: { ...read.marks, added } };
    } catch (error) {
      return fail(error);
    }
  });
  ipcMain.handle("notes:update", (_, rawId: unknown, raw: unknown) => mutate(() => repository.update(id(rawId), parseUpdateInput(raw))));
  ipcMain.handle("notes:remove", (_, rawId: unknown) => mutate(() => repository.remove(id(rawId))));
  ipcMain.handle("notes:restore", (_, rawId: unknown) => mutate(() => repository.restore(id(rawId))));
  ipcMain.handle("notes:add-anchor", (_, rawId: unknown, rawAnchor: unknown, rawSource: unknown) =>
    mutate(() => repository.addAnchor(
      id(rawId, "noteId"),
      parseAnchorInput(rawAnchor),
      rawSource === undefined || rawSource === null ? null : parseSourceInput(rawSource),
    )));
  ipcMain.handle("notes:cite", (_, rawId: unknown, rawPassage: unknown, rawSource: unknown) =>
    mutate(() => repository.cite(
      id(rawId, "noteId"),
      parseAnchorInput(rawPassage),
      rawSource === undefined || rawSource === null ? null : parseSourceInput(rawSource),
    )));
  ipcMain.handle("notes:remove-anchor", (_, rawId: unknown) => mutate(() => repository.removeAnchor(id(rawId, "anchorId"))));
  ipcMain.handle("notes:link", (_, rawA: unknown, rawB: unknown) => mutate(() => repository.link(id(rawA, "noteAId"), id(rawB, "noteBId"))));
  ipcMain.handle("notes:unlink", (_, rawA: unknown, rawB: unknown) => mutate(() => repository.unlink(id(rawA, "noteAId"), id(rawB, "noteBId"))));
  ipcMain.handle("notes:export-markdown", async (_, rawName: unknown, rawContent: unknown) => {
    try {
      if (!dependencies.saveTextFile) return fail(new Error("Export is not available"));
      const name = nonEmptyString(rawName, "name", 200).replace(/[\\/:*?"<>|]+/g, " ").trim() || "notes";
      const content = optionalString(rawContent, "content", 20_000_000) ?? "";
      return { success: true as const, payload: await dependencies.saveTextFile(`${name}.md`, content) };
    } catch (error) {
      return fail(error);
    }
  });
}
