import { useCallback } from "react";
import { useNavigate } from "react-router-dom";
import type { Note, NoteAnchor, NoteSource } from "../../core/notes";
import type { BookWithThumbnail } from "../../types/LibraryTypes";
import { resolveLibraryBook } from "../library/openLibraryBook";
import { navigateToReader } from "../reader-tabs/readerLaunch";
import { requestNoteFocus, requestReveal } from "./notebookSession";

/** Opens a book or page in the reader: where it was left or, given a note, at its passage. */
export function useOpenSource(booksByHash: Map<string, BookWithThumbnail>) {
  const navigate = useNavigate();
  return useCallback(async (source: NoteSource, at?: { note: Note; anchor: NoteAnchor }) => {
    if (at) {
      requestReveal(at.anchor);
      requestNoteFocus(at.note.id, false);
    }
    const openNotebook = Boolean(at);
    if (source.kind === "web") {
      if (source.url) navigate("/reading", { state: { fileHash: source.key, webUrl: source.url, fileName: source.title, openNotebook, navigationId: crypto.randomUUID() } });
      return;
    }
    const launch = await resolveLibraryBook({ fileHash: source.key, filePath: booksByHash.get(source.key)?.filePath ?? source.filePath ?? "" });
    if (launch) navigateToReader(navigate, { ...launch, openNotebook });
  }, [booksByHash, navigate]);
}
