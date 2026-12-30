import { useCallback, useEffect, useMemo } from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import {
  DEFAULT_NOTE_COLOR,
  notesForSource,
  type CreateNoteInput,
  type Note,
  type NoteAnchor,
  type NoteAnchorInput,
  type NoteLink,
  type NoteSourceInput,
  type NotesSnapshot,
  type UpdateNoteInput,
} from "../../core/notes";

export const NOTES_QUERY_KEY = ["notes", "snapshot"] as const;
const EMPTY_SNAPSHOT: NotesSnapshot = { notes: [], links: [], sources: [] };

type NotesResult<T> = { success: true; payload: T } | { success: false; error: string };

async function unwrap<T>(request: Promise<NotesResult<T>>): Promise<T> {
  const result = await request;
  if (result.success === false) throw new Error((result as { error: string }).error);
  return (result as { payload: T }).payload;
}

function notesApi() {
  const api = window.api?.notes;
  if (!api) throw new Error("Notes are only available in the desktop app");
  return api;
}

export function notesAvailable(): boolean {
  return Boolean(window.api?.notes);
}

// One subscription per query client, however many components read notes.
const subscribedClients = new WeakSet<QueryClient>();

function useNotesSync(queryClient: QueryClient) {
  useEffect(() => {
    if (!notesAvailable() || subscribedClients.has(queryClient)) return;
    subscribedClients.add(queryClient);
    const unsubscribe = window.api.notes.onChanged(() => {
      void queryClient.invalidateQueries({ queryKey: NOTES_QUERY_KEY });
    });
    return () => {
      unsubscribe();
      subscribedClients.delete(queryClient);
    };
  }, [queryClient]);
}

/** Every note, link and source; refreshed whenever any window changes notes. */
export function useNotesSnapshot(): { snapshot: NotesSnapshot; isLoading: boolean; error: Error | null } {
  const queryClient = useQueryClient();
  useNotesSync(queryClient);
  const query = useQuery({
    queryKey: NOTES_QUERY_KEY,
    queryFn: () => unwrap(notesApi().snapshot()),
    enabled: notesAvailable(),
    staleTime: 30_000,
  });
  return { snapshot: query.data ?? EMPTY_SNAPSHOT, isLoading: query.isLoading, error: query.error };
}

/** Notes started from or citing one source. */
export function useSourceNotes(sourceKey: string | null | undefined): Note[] {
  const { snapshot } = useNotesSnapshot();
  return useMemo(() => (sourceKey ? notesForSource(snapshot.notes, sourceKey) : []), [snapshot.notes, sourceKey]);
}

function upsertNote(snapshot: NotesSnapshot | undefined, note: Note | null | undefined): NotesSnapshot | undefined {
  if (!snapshot || !note) return snapshot;
  const exists = snapshot.notes.some((candidate) => candidate.id === note.id);
  return {
    ...snapshot,
    notes: exists ? snapshot.notes.map((candidate) => (candidate.id === note.id ? note : candidate)) : [note, ...snapshot.notes],
  };
}

function definedOnly<T extends object>(input: T): Partial<T> {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)) as Partial<T>;
}

export interface NoteActions {
  create(input: CreateNoteInput): Promise<Note>;
  update(id: string, input: UpdateNoteInput): Promise<Note>;
  remove(id: string): Promise<void>;
  restore(id: string): Promise<Note | null>;
  addAnchor(noteId: string, anchor: NoteAnchorInput, source?: NoteSourceInput | null): Promise<Note>;
  removeAnchor(anchorId: string): Promise<Note | null>;
  cite(noteId: string, passage: NoteAnchorInput, source?: NoteSourceInput | null): Promise<NoteAnchor>;
  link(noteAId: string, noteBId: string): Promise<NoteLink>;
  unlink(noteAId: string, noteBId: string): Promise<void>;
  exportMarkdown(name: string, content: string): Promise<string | null>;
}

/**
 * Mutations. Results are merged into the cached snapshot right away so the
 * reader and the Caderno update without waiting for the refetch.
 */
export function useNoteActions(): NoteActions {
  const queryClient = useQueryClient();
  const merge = useCallback((note: Note | null | undefined) => {
    queryClient.setQueryData<NotesSnapshot>(NOTES_QUERY_KEY, (current) => upsertNote(current, note));
  }, [queryClient]);

  return useMemo<NoteActions>(() => ({
    async create(input) {
      if (input.id) {
        // One that is being written: it is there from the first word.
        const now = new Date().toISOString();
        merge({
          id: input.id, sourceKey: input.source?.key ?? null, title: input.title?.trim() || null, body: input.body ?? "",
          color: input.color ?? DEFAULT_NOTE_COLOR, tags: input.tags ?? [], anchors: [], citations: [], createdAt: now, updatedAt: now,
        });
      }
      const note = await unwrap(notesApi().create(input));
      merge(note);
      return note;
    },
    async update(id, input) {
      // Shown at once: a note just closed must not go back to what it was for a moment.
      queryClient.setQueryData<NotesSnapshot>(NOTES_QUERY_KEY, (current) => current && ({
        ...current,
        notes: current.notes.map((note) => (note.id === id ? { ...note, ...definedOnly(input) } : note)),
      }));
      const note = await unwrap(notesApi().update(id, input));
      merge(note);
      return note;
    },
    async remove(id) {
      await unwrap(notesApi().remove(id));
      queryClient.setQueryData<NotesSnapshot>(NOTES_QUERY_KEY, (current) => current && ({
        ...current,
        notes: current.notes.filter((note) => note.id !== id),
        links: current.links.filter((link) => link.noteAId !== id && link.noteBId !== id),
      }));
    },
    async restore(id) {
      const note = await unwrap(notesApi().restore(id));
      merge(note);
      return note;
    },
    async addAnchor(noteId, anchor, source) {
      const note = await unwrap(notesApi().addAnchor(noteId, anchor, source));
      merge(note);
      return note;
    },
    async removeAnchor(anchorId) {
      const note = await unwrap(notesApi().removeAnchor(anchorId));
      merge(note);
      return note;
    },
    async cite(noteId, passage, source) {
      const citation = await unwrap(notesApi().cite(noteId, passage, source));
      queryClient.setQueryData<NotesSnapshot>(NOTES_QUERY_KEY, (current) => current && ({
        ...current,
        notes: current.notes.map((note) => (note.id === noteId ? { ...note, citations: [...note.citations, citation] } : note)),
      }));
      return citation;
    },
    async link(noteAId, noteBId) {
      const link = await unwrap(notesApi().link(noteAId, noteBId));
      queryClient.setQueryData<NotesSnapshot>(NOTES_QUERY_KEY, (current) => current && ({
        ...current,
        links: [...current.links.filter((item) => !(item.noteAId === link.noteAId && item.noteBId === link.noteBId)), link],
      }));
      return link;
    },
    async unlink(noteAId, noteBId) {
      await unwrap(notesApi().unlink(noteAId, noteBId));
      queryClient.setQueryData<NotesSnapshot>(NOTES_QUERY_KEY, (current) => current && ({
        ...current,
        links: current.links.filter((item) => !((item.noteAId === noteAId && item.noteBId === noteBId) || (item.noteAId === noteBId && item.noteBId === noteAId))),
      }));
    },
    exportMarkdown(name, content) {
      return unwrap(notesApi().exportMarkdown(name, content));
    },
  }), [merge, queryClient]);
}
