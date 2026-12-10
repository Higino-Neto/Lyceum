import { useEffect, useRef } from "react";
import { runBookIntake, readableTitle } from "../library/bookIntake";
import { bookFileUrl } from "../library/bookFiles";
import { guessTitle } from "../storage";
import type { MobileBook, MobileLibraryState } from "../types";

function needsIntake(book: MobileBook) {
  if (book.thumbnailExtractAttempted) return false;
  if (book.fileType !== "pdf" && book.fileType !== "epub") return false;
  return Boolean(book.storagePath || book.sourceUri);
}

/**
 * Extracts covers and metadata one book at a time, after start-up has
 * settled and never while a book is open, so it cannot cause jank.
 */
export function useBookIntakeQueue({ books, ready, paused, setState }: { books: MobileBook[]; ready: boolean; paused: boolean; setState: React.Dispatch<React.SetStateAction<MobileLibraryState>> }) {
  const running = useRef(false);
  const attempted = useRef(new Set<string>());
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  useEffect(() => {
    if (!ready || paused || running.current) return undefined;
    const queue = books.filter((book) => needsIntake(book) && !attempted.current.has(book.id));
    if (!queue.length) return undefined;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      running.current = true;
      try {
        for (const book of queue) {
          if (cancelled || pausedRef.current) break;
          attempted.current.add(book.id);
          const url = await bookFileUrl(book);
          const patch = url ? await runBookIntake(book, url) : { thumbnailExtractAttempted: true };
          setState((current) => ({
            ...current,
            books: current.books.map((item) => {
              if (item.id !== book.id) return item;
              const autoTitle = item.title === readableTitle(item.fileName) || item.title === guessTitle(item.fileName);
              const next = { ...item, ...patch };
              if (!autoTitle) next.title = item.title;
              if (item.author && patch.author) next.author = item.author;
              if (item.totalPages > 1 && item.fileType === "pdf") next.totalPages = patch.totalPages ?? item.totalPages;
              return next;
            }),
          }));
          await new Promise((resolve) => window.setTimeout(resolve, 150));
        }
      } finally {
        running.current = false;
      }
    }, 2500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [books, paused, ready, setState]);
}
