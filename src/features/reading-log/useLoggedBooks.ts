import { useCallback, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getAllBooks } from "../../api/database";
import getReadings from "../../utils/getReadings";
import type { DocumentRecord } from "../../types/LibraryTypes";
import { externalBooks, linkedBooks } from "./externalBooks";

/** What the reading log holds about one book. */
export interface ReadingTotals {
  pages: number;
  minutes: number;
  sessions: number;
  /** Date of the last reading (YYYY-MM-DD). */
  last: string;
}

/** Logged books, the library files they may belong to, and pages read per book. */
export function useLoggedBooks(enabled = true) {
  const queryClient = useQueryClient();
  const books = useQuery({ queryKey: ["books"], queryFn: getAllBooks, staleTime: 5 * 60_000, enabled });
  const readings = useQuery({ queryKey: ["readings"], queryFn: getReadings, enabled });
  const files = useQuery({
    queryKey: ["books", "library-files"],
    queryFn: async () => ((await window.api?.getDocuments?.()) ?? []) as DocumentRecord[],
    staleTime: 60_000,
    enabled: enabled && Boolean(window.api?.getDocuments),
  });

  const totals = useMemo(() => {
    const byBook = new Map<string, ReadingTotals>();
    for (const reading of readings.data ?? []) {
      if (!reading.book_id) continue;
      const current = byBook.get(reading.book_id) ?? { pages: 0, minutes: 0, sessions: 0, last: "" };
      const date = String(reading.reading_date);
      byBook.set(reading.book_id, {
        pages: current.pages + Number(reading.pages),
        minutes: current.minutes + Number(reading.reading_time || 0),
        sessions: current.sessions + 1,
        last: date > current.last ? date : current.last,
      });
    }
    return byBook;
  }, [readings.data]);
  const external = useMemo(
    // Until the files are known nothing can be called external.
    () => (files.data ? externalBooks(books.data ?? [], files.data) : []),
    [books.data, files.data],
  );
  const linked = useMemo(
    // Files get a book id without being read too (merged formats): only logged ones count.
    () => linkedBooks(books.data ?? [], files.data ?? []).filter(({ book }) => totals.has(book.id)),
    [books.data, files.data, totals],
  );
  const refresh = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["books"] }),
      queryClient.invalidateQueries({ queryKey: ["readings"] }),
    ]);
  }, [queryClient]);

  return { books: books.data ?? EMPTY, files: files.data ?? EMPTY, external, linked, totals, isLoading: books.isLoading || files.isLoading, refresh };
}

const EMPTY: never[] = [];
