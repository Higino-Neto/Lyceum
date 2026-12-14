import { Tip } from "../../../../components/ui/Tip";
import { useCallback, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { FileUp, Keyboard } from "lucide-react";
import { OPEN_SHORTCUTS_EVENT } from "../../../../components/ShortcutSheet";
import { useTabContext } from "../../../../contexts/TabContext";
import { fetchAllLibraryBooks } from "../../../../components/library/fetchAllLibraryBooks";
import { resolveLibraryBook } from "../../../../features/library/openLibraryBook";
import { bookLocation } from "../../../../features/reader-tabs/model/locations";
import { formatNumber, useLanguage, useTranslation } from "../../../../i18n";
import type { BookWithThumbnail } from "../../../../types/LibraryTypes";
import { BookCover } from "../../../DashboardPage/components/ContinueReading";
import ProgressBar from "../../../DashboardPage/components/stats/ProgressBar";
import { useLibrarySummary, useThumbnails } from "../../../DashboardPage/hooks/useDashboardData";
import { LIBRARY_BOOKS_QUERY_KEY } from "./libraryBooksQuery";

interface NewTabPageProps {
  tabId: string;
  onOpenFile: () => void;
}

/** What a new tab shows under the omnibox: books in progress and recent ones. */
export default function NewTabPage({ tabId, onOpenFile }: NewTabPageProps) {
  const { t } = useTranslation();
  const { language } = useLanguage();
  const { tabs, openLocation } = useTabContext();
  const { data: summary } = useLibrarySummary();
  const booksQuery = useQuery({
    queryKey: LIBRARY_BOOKS_QUERY_KEY,
    queryFn: fetchAllLibraryBooks,
    enabled: Boolean(window.api?.listBooks),
    staleTime: 60_000,
  });

  const openHashes = useMemo(() => new Set(tabs.map((tab) => tab.fileHash)), [tabs]);
  const continueReading = (summary?.continueReading ?? []).filter((book) => !openHashes.has(book.fileHash)).slice(0, 4);
  const continueHashes = new Set(continueReading.map((book) => book.fileHash));
  const recent = (booksQuery.data ?? [])
    .filter((book) => book.lastOpenedAt && !openHashes.has(book.fileHash) && !continueHashes.has(book.fileHash))
    .sort((left, right) => new Date(right.lastOpenedAt).getTime() - new Date(left.lastOpenedAt).getTime())
    .slice(0, 8);
  const thumbnails = useThumbnails([...continueReading, ...recent].map((book) => book.thumbnailPath));

  const open = useCallback(async (book: Pick<BookWithThumbnail, "filePath" | "fileHash"> | null) => {
    if (!book) {
      toast.error(t("library:toasts.openFileFailed"));
      return;
    }
    const launch = await resolveLibraryBook(book);
    if (!launch) return;
    openLocation(
      bookLocation(launch.fileHash, launch.fileName, launch.fileType, { filePath: launch.filePath, source: "library" }),
      { disposition: "current", tabId, buffer: launch.fileBuffer },
    );
  }, [openLocation, t, tabId]);

  const openById = useCallback(async (id: number) => {
    const book = (await window.api?.getBookById(id)) as BookWithThumbnail | null | undefined;
    await open(book ?? null);
  }, [open]);

  const isEmpty = continueReading.length === 0 && recent.length === 0 && !booksQuery.isLoading;

  return (
    <div className="h-full overflow-y-auto bg-surface">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-6 py-10">
        {continueReading.length > 0 && (
          <section>
            <h2 className="mb-3 text-[11px] font-semibold uppercase tracking-wide text-foreground-subtle">
              {t("tabs:newTabPage.continueReading")}
            </h2>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {continueReading.map((book) => {
                const ratio = book.numPages > 0 ? Math.min(1, book.currentPage / book.numPages) : 0;
                return (
                  <button
                    key={book.id}
                    type="button"
                    onClick={() => void openById(book.id)}
                    className="flex min-w-0 items-center gap-3 rounded-md p-2 text-left transition-colors hover:bg-surface-muted"
                  >
                    <BookCover src={book.thumbnailPath ? thumbnails[book.thumbnailPath] : null} title={book.title} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-foreground">{book.title}</span>
                      <span className="block truncate text-xs text-foreground-subtle">{book.author}</span>
                      <ProgressBar value={book.currentPage} max={book.numPages} className="mt-2" />
                      <span className="mt-1 block text-[11px] tabular-nums text-foreground-subtle">
                        {formatNumber(Math.round(ratio * 100), language)}%
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {recent.length > 0 && (
          <section>
            <h2 className="mb-3 text-[11px] font-semibold uppercase tracking-wide text-foreground-subtle">
              {t("tabs:newTabPage.recent")}
            </h2>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-4">
              {recent.map((book) => (
                <button
                  key={book.fileHash}
                  type="button"
                  onClick={() => void open(book)}
                  className="flex min-w-0 flex-col gap-2 rounded-md p-2 text-left transition-colors hover:bg-surface-muted"
                >
                  <BookCover
                    src={book.thumbnailPath ? thumbnails[book.thumbnailPath] : null}
                    title={book.title}
                    className="aspect-[2/3] h-auto w-full"
                  />
                  <span className="line-clamp-2 text-xs text-foreground">{book.title}</span>
                </button>
              ))}
            </div>
          </section>
        )}

        {isEmpty && (
          <p className="text-center text-sm text-foreground-subtle">{t("tabs:newTabPage.empty")}</p>
        )}

        <div className="flex flex-col items-center gap-3">
          <button
            type="button"
            onClick={onOpenFile}
            className="flex items-center gap-2 rounded-md px-3 py-1.5 text-sm text-foreground-muted transition-colors hover:bg-surface-muted hover:text-foreground"
          >
            <FileUp size={15} />
            {t("tabs:openFile")}
          </button>
          <Tip content={t("common:shortcuts.open")} shortcut="?">
            <button
              type="button"
              aria-label={t("common:shortcuts.open")}
              onClick={() => window.dispatchEvent(new Event(OPEN_SHORTCUTS_EVENT))}
              className="grid h-8 w-8 place-items-center rounded-md text-foreground-subtle transition-colors hover:bg-surface-muted hover:text-foreground"
            >
              <Keyboard size={15} />
            </button>
          </Tip>
        </div>
      </div>
    </div>
  );
}
