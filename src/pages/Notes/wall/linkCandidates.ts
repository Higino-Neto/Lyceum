import { filterNotes, type Note } from "../../../core/notes";

/** Notes to link to: those with something written first, the rest when searched. */
export function linkCandidates(notes: Note[], query: string, limit = 8): Note[] {
  const found = filterNotes(notes, { query, kind: query.trim() ? "all" : "written" });
  return found.slice(0, limit);
}
