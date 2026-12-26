import { FormEvent, KeyboardEvent, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BookOpen,
  CalendarDays,
  Check,
  Loader2,
  MoreVertical,
  NotebookPen,
  Plus,
  Send,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import toast from "react-hot-toast";
import { motion, useReducedMotion } from "motion/react";
import { createReadingEntry, getAllBooks, updateBook } from "../../../api/database";
import type { SupabaseBook } from "../../../api/database";
import { useLocalStorage } from "../../../hooks/useLocalStorage";
import { useSelectedUsers } from "../../../contexts/SelectedUsersContext";
import type TableReading from "../../../types/TableReading";
import getReadings from "../../../utils/getReadings";
import { useTranslation } from "../../../i18n";
import { useThumbnails } from "../hooks/useDashboardData";
import EmptyPrompt from "../../../components/ui/EmptyPrompt";
import { goToRegisterReading } from "../registerFocus";
import BookProgress from "./BookProgress";
import { BookCover } from "./ContinueReading";
import { getFrequentRecentBooks, normalizeTitle, toLocalIsoDate, type FrequentReadingBook } from "./frequentBooks";

type DraftDateMode = "today" | "yesterday";

interface QuickReadingDraft {
  pages: string;
  readingTime: string;
  dateMode: DraftDateMode;
}

const ICON_SIZE = 15;
const STROKE_WIDTH = 1.5;
const QUICK_CONTROL_SELECTOR = "[data-quick-reading-control]";
const QUICK_BOOK_LIMIT_HEIGHT = "max-h-[236px]";
const EMPTY_READINGS: TableReading[] = [];
const EMPTY_REGISTERED_BOOKS: SupabaseBook[] = [];

function getDateForMode(mode: DraftDateMode): string {
  const date = new Date();
  if (mode === "yesterday") {
    date.setDate(date.getDate() - 1);
  }
  return toLocalIsoDate(date);
}

function focusNextQuickControl(current: HTMLElement) {
  const controls = Array.from(
    document.querySelectorAll<HTMLElement>(QUICK_CONTROL_SELECTOR),
  ).filter((element) => {
    if (element.hasAttribute("disabled")) return false;
    if (element.getAttribute("aria-disabled") === "true") return false;
    return element.tabIndex >= 0;
  });

  if (controls.length === 0) return;

  const currentIndex = controls.indexOf(current);
  const next = controls[currentIndex + 1] ?? controls[0];
  next.focus();
}

function scheduleFocus(callback: () => void) {
  if (typeof window.requestAnimationFrame === "function") {
    window.requestAnimationFrame(callback);
    return;
  }

  window.setTimeout(callback, 0);
}

function bookToQuickReading(book: SupabaseBook): FrequentReadingBook {
  return {
    key: book.id,
    title: book.title,
    bookId: book.id,
    categoryId: book.category_id || undefined,
    recentPages: 0,
    totalPages: 0,
    todayPages: 0,
    latestRecentReadingTime: 0,
  };
}

interface LocalFile { numPages: number; thumbnailPath: string | null }

/** Library file behind each quick-log book: gives its cover and, when no total was typed, its page count. */
async function loadLocalFiles(books: Array<{ key: string; title: string; bookId?: string }>): Promise<Record<string, LocalFile>> {
  const api = window.api;
  if (!api?.getDocumentsByBookId) return {};
  const found = await Promise.all(books.map(async (book) => {
    const linked = book.bookId ? await api.getDocumentsByBookId(book.bookId).catch(() => []) : [];
    const file = linked[0] ?? await api.getDocumentByTitle(book.title).catch(() => null);
    return file ? [[book.key, { numPages: Number(file.numPages) || 0, thumbnailPath: file.thumbnailPath ?? null }] as const] : [];
  }));
  return Object.fromEntries(found.flat());
}

function handleFastKeyDown(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== "Enter" && event.key !== " ") return;

  event.preventDefault();
  const target = event.currentTarget;

  if (target instanceof HTMLButtonElement) {
    target.click();
  }

  scheduleFocus(() => focusNextQuickControl(target));
}

export default function ReadingStatsCard() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { selectedUsers } = useSelectedUsers();
  const reduceMotion = useReducedMotion();
  const { data: readingsData, isLoading } = useQuery({
    queryKey: ["readings"],
    queryFn: getReadings,
  });
  const { data: registeredBooksData, isLoading: booksLoading } = useQuery({
    queryKey: ["books"],
    queryFn: getAllBooks,
    staleTime: 1000 * 60 * 5,
  });
  const readings = readingsData ?? EMPTY_READINGS;
  const registeredBooks = registeredBooksData ?? EMPTY_REGISTERED_BOOKS;
  const [drafts, setDrafts] = useState<Record<string, QuickReadingDraft>>({});
  const [hiddenBookKeys, setHiddenBookKeys] = useLocalStorage<string[]>(
    "quick_reading_hidden_books",
    [],
  );
  const [addedBookIds, setAddedBookIds] = useLocalStorage<string[]>(
    "quick_reading_added_books",
    [],
  );
  const [addPanelOpen, setAddPanelOpen] = useState(false);
  const [addBookSearch, setAddBookSearch] = useState("");
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [actionMenuBookKey, setActionMenuBookKey] = useState<string | null>(
    null,
  );
  const [feedbackPhase, setFeedbackPhase] = useState<
    Record<string, "idle" | "sending" | "success" | "error">
  >({});
  const [dailyGoal] = useLocalStorage<number>("daily_reading_goal_pages", 0);

  const frequentBooks = useMemo(
    () => getFrequentRecentBooks(readings),
    [readings],
  );

  const registeredBooksById = useMemo(() => {
    return new Map(registeredBooks.map((book) => [book.id, book]));
  }, [registeredBooks]);

  const quickBooks = useMemo(() => {
    const hidden = new Set(hiddenBookKeys);
    const booksByKey = new Map<string, FrequentReadingBook>();

    frequentBooks.forEach((book) => {
      if (!hidden.has(book.key)) {
        booksByKey.set(book.key, book);
      }
    });

    addedBookIds.forEach((bookId) => {
      const book = registeredBooksById.get(bookId);
      if (!book || hidden.has(book.id) || booksByKey.has(book.id)) return;
      const read = readings.reduce((sum, reading) => (reading.book_id === bookId ? sum + reading.pages : sum), 0);
      booksByKey.set(book.id, { ...bookToQuickReading(book), totalPages: read });
    });

    return Array.from(booksByKey.values());
  }, [addedBookIds, frequentBooks, hiddenBookKeys, readings, registeredBooksById]);

  const { data: localFiles } = useQuery({
    queryKey: ["books", "quick-log-files", quickBooks.map((book) => book.key)],
    queryFn: () => loadLocalFiles(quickBooks),
    enabled: quickBooks.length > 0 && Boolean(window.api?.getDocumentsByBookId),
    staleTime: 60_000,
  });
  const thumbnails = useThumbnails(Object.values(localFiles ?? {}).map((file) => file.thumbnailPath));
  const saveTotal = async (book: FrequentReadingBook, typed: string) => {
    const total = typed.trim() ? Math.min(32_000, Math.max(1, Math.round(Number(typed)))) : null;
    if (!book.bookId || Number.isNaN(total)) return;
    try {
      await updateBook(book.bookId, { total_pages: total });
      await queryClient.invalidateQueries({ queryKey: ["books"] });
      setActionMenuBookKey(null);
    } catch {
      toast.error(t("library:external.saveFailed"));
    }
  };

  const availableBooksToAdd = useMemo(() => {
    const visibleKeys = new Set(quickBooks.map((book) => book.key));
    return registeredBooks.filter((book) => !visibleKeys.has(book.id));
  }, [quickBooks, registeredBooks]);

  const suggestedBooksToAdd = useMemo(() => {
    const query = normalizeTitle(addBookSearch);
    const matches = query
      ? availableBooksToAdd.filter((book) => {
          const title = normalizeTitle(book.title);
          const author = normalizeTitle(book.author || "");
          return title.includes(query) || author.includes(query);
        })
      : availableBooksToAdd;

    return matches.slice(0, 8);
  }, [addBookSearch, availableBooksToAdd]);

  const isExpandedByLeaderboard = selectedUsers.length > 0;

  const todayPages = useMemo(() => {
    const todayIso = toLocalIsoDate(new Date());
    return readings
      .filter((r) => r.reading_date === todayIso)
      .reduce((sum, r) => sum + r.pages, 0);
  }, [readings]);

  useEffect(() => {
    setDrafts((current) => {
      const next: Record<string, QuickReadingDraft> = {};
      let changed = Object.keys(current).length !== quickBooks.length;

      quickBooks.forEach((book) => {
        next[book.key] = current[book.key] ?? {
          pages: "",
          readingTime: "",
          dateMode: "today",
        };
        if (next[book.key] !== current[book.key]) {
          changed = true;
        }
      });

      return changed ? next : current;
    });
  }, [quickBooks]);

  const updateDraft = (key: string, patch: Partial<QuickReadingDraft>) => {
    setDrafts((current) => ({
      ...current,
      [key]: {
        pages: "",
        readingTime: "",
        dateMode: "today",
        ...current[key],
        ...patch,
      },
    }));
  };

  const handleSubmit = async (
    event: FormEvent<HTMLFormElement>,
    book: FrequentReadingBook,
  ) => {
    event.preventDefault();

    const draft = drafts[book.key] ?? {
      pages: "",
      readingTime: "",
      dateMode: "today" as DraftDateMode,
    };
    const pages = Number(draft.pages);
    const readingTime = Number(draft.readingTime);

    if (!book.categoryId) {
      toast.error(t("dashboard:toasts.missingCategory"));
      return;
    }

    if (!Number.isFinite(pages) || pages <= 0) {
      toast.error(t("dashboard:toasts.missingPages"));
      return;
    }

    if (!Number.isFinite(readingTime) || readingTime <= 0) {
      toast.error(t("dashboard:toasts.missingReadingTime"));
      return;
    }

    try {
      setFeedbackPhase((prev) => ({ ...prev, [book.key]: "sending" }));

      await createReadingEntry(
        book.title,
        pages,
        getDateForMode(draft.dateMode),
        readingTime,
        book.categoryId,
        book.bookId,
      );

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["readings"] }),
        queryClient.invalidateQueries({ queryKey: ["ranking"] }),
        queryClient.invalidateQueries({ queryKey: ["selectedUsersReadings"] }),
      ]);

      setDrafts((current) => ({
        ...current,
        [book.key]: {
          pages: "",
          readingTime: "",
          dateMode: current[book.key]?.dateMode ?? "today",
        },
      }));

      setFeedbackPhase((prev) => ({ ...prev, [book.key]: "success" }));
      setTimeout(() => {
        setFeedbackPhase((prev) => ({ ...prev, [book.key]: "idle" }));
      }, 800);

      const metaBatida = dailyGoal > 0 && todayPages + pages >= dailyGoal;
      window.dispatchEvent(
        new CustomEvent("lyceum:reading-submitted", {
          detail: { pages, metaBatida },
        }),
      );

      toast.success(t("dashboard:toasts.readingRegistered"));
    } catch (error) {
      console.error("Error saving quick reading:", error);
      setFeedbackPhase((prev) => ({ ...prev, [book.key]: "error" }));
      setTimeout(() => {
        setFeedbackPhase((prev) => ({ ...prev, [book.key]: "idle" }));
      }, 600);
      toast.error(t("dashboard:toasts.registerFailed"));
    }
  };

  const handleRemoveBook = (book: FrequentReadingBook) => {
    setHiddenBookKeys((current) =>
      current.includes(book.key) ? current : [...current, book.key],
    );
    if (book.bookId) {
      setAddedBookIds((current) => current.filter((id) => id !== book.bookId));
    }
    toast.success(t("dashboard:toasts.bookRemoved"));
  };

  const handleAddRegisteredBook = (bookId: string) => {
    if (!bookId) return;

    setAddedBookIds((current) =>
      current.includes(bookId) ? current : [...current, bookId],
    );
    setHiddenBookKeys((current) => current.filter((key) => key !== bookId));
    setAddBookSearch("");
    setSuggestionsOpen(false);
    setAddPanelOpen(false);
  };

  const renderHeader = () => (
    <div className="flex items-center justify-between gap-2 text-foreground-subtle">
      <div className="flex items-center gap-2">
        <BookOpen size={ICON_SIZE} strokeWidth={STROKE_WIDTH} />
      </div>
      <button
        type="button"
        onClick={() => setAddPanelOpen((open) => !open)}
        className="inline-flex h-6 w-6 items-center justify-center rounded-sm border border-border-strong cursor-pointer text-foreground transition hover:border-border-strong hover:text-foreground"
        title={
          addPanelOpen
            ? t("dashboard:quickReading.closeBookPicker")
            : t("dashboard:quickReading.addRegisteredBook")
        }
        aria-label={
          addPanelOpen
            ? t("dashboard:quickReading.closeBookPicker")
            : t("dashboard:quickReading.addRegisteredBook")
        }
      >
        {addPanelOpen ? (
          <X size={ICON_SIZE} strokeWidth={STROKE_WIDTH} />
        ) : (
          <Plus size={ICON_SIZE} strokeWidth={STROKE_WIDTH} />
        )}
      </button>
    </div>
  );

  const renderAddPanel = () => {
    if (!addPanelOpen) return null;

    return (
      <div className="relative rounded-sm">
        <input
          type="text"
          value={addBookSearch}
          onChange={(event) => {
            setAddBookSearch(event.target.value);
            setSuggestionsOpen(true);
          }}
          onFocus={() => setSuggestionsOpen(true)}
          onBlur={() => window.setTimeout(() => setSuggestionsOpen(false), 120)}
          className="h-9 w-full rounded-sm border border-border-strong bg-surface px-2 text-sm text-foreground placeholder:text-input-placeholder focus:border-primary"
          aria-label={t("dashboard:quickReading.searchRegisteredBook")}
          placeholder={
            booksLoading
              ? t("dashboard:quickReading.loadingBooks")
              : t("dashboard:quickReading.searchPlaceholder")
          }
          disabled={booksLoading || availableBooksToAdd.length === 0}
        />

        {suggestionsOpen ? (
          <div className="absolute left-2 right-2 top-[calc(100%+0.25rem)] z-20 max-h-56 overflow-y-auto rounded-sm border border-border-strong bg-surface shadow-xl shadow-shadow">
            {booksLoading ? (
              <div className="px-3 py-2 text-sm text-foreground-subtle">
                {t("dashboard:quickReading.loadingBooks")}
              </div>
            ) : suggestedBooksToAdd.length > 0 ? (
              suggestedBooksToAdd.map((book) => (
                <button
                  key={book.id}
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => handleAddRegisteredBook(book.id)}
                  className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm text-foreground transition hover:bg-surface-muted"
                  aria-label={t("dashboard:quickReading.addBook", {
                    book: book.title,
                  })}
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium">
                      {book.title}
                    </span>
                    {book.author ? (
                      <span className="block truncate text-xs text-foreground-subtle">
                        {book.author}
                      </span>
                    ) : null}
                  </span>
                  <Plus
                    size={ICON_SIZE}
                    strokeWidth={STROKE_WIDTH}
                    className="shrink-0 text-primary"
                  />
                </button>
              ))
            ) : (
              <div className="px-3 py-2 text-sm text-foreground-subtle">
                {t("dashboard:quickReading.noRegisteredBooks")}
              </div>
            )}
          </div>
        ) : null}
      </div>
    );
  };

  if (isLoading) {
    return (
      <div className="h-full rounded-sm border border-border bg-surface p-4">
        <div className="h-5 w-28 animate-pulse rounded bg-surface-muted" />
        <div className="mt-4 space-y-3">
          {[0, 1, 2].map((item) => (
            <div
              key={item}
              className="h-12 animate-pulse rounded-sm bg-surface-muted"
            />
          ))}
        </div>
      </div>
    );
  }

  if (quickBooks.length === 0) {
    return (
      <div className="flex h-full flex-col gap-3 rounded-sm border border-border bg-surface p-4">
        {renderHeader()}
        {renderAddPanel()}
        {!addPanelOpen && (
          <EmptyPrompt
            className="flex-1"
            icon={<Zap size={18} />}
            title={t("dashboard:empty.quickTitle")}
            description={t("dashboard:empty.quickText")}
            action={availableBooksToAdd.length > 0
              ? { label: t("dashboard:empty.quickAction"), icon: <Plus size={14} />, onClick: () => setAddPanelOpen(true) }
              : { label: t("dashboard:empty.chartsAction"), icon: <NotebookPen size={14} />, onClick: goToRegisterReading }}
          />
        )}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col gap-3 rounded-sm border border-border bg-surface p-4">
      {renderHeader()}
      {renderAddPanel()}

      <div
        className={`flex flex-1 flex-col gap-2 ${
          isExpandedByLeaderboard
            ? "overflow-visible"
            : `${QUICK_BOOK_LIMIT_HEIGHT} overflow-y-auto pr-1`
        }`}
      >
        {quickBooks.map((book, index) => {
          const draft = drafts[book.key] ?? {
            pages: "",
            readingTime: "",
            dateMode: "today",
          };
          const tabStart = index * 4 + 1;
          const phase = feedbackPhase[book.key] ?? "idle";
          const canSubmit = Boolean(book.categoryId) && phase === "idle";
          const registered = book.bookId ? registeredBooksById.get(book.bookId) : undefined;
          const local = localFiles?.[book.key];
          const bookTotal = registered?.total_pages || local?.numPages || 0;
          const cover = (local?.thumbnailPath ? thumbnails[local.thumbnailPath] : null) ?? registered?.thumbnail_url;

          return (
            <form
              key={book.key}
              onSubmit={(event) => handleSubmit(event, book)}
              className="relative grid grid-cols-[minmax(3rem,1fr)_minmax(3rem,1fr)_auto_auto] items-center gap-2 rounded-sm border border-border bg-surface-muted p-2"
            >
              <div className="col-span-4 flex min-w-0 items-center">
                <div>
                  <button
                    type="button"
                    onClick={() =>
                      setActionMenuBookKey((current) =>
                        current === book.key ? null : book.key,
                      )
                    }
                    className="flex h-9 w-5 cursor-pointer items-center justify-center rounded-sm hover:bg-surface-muted text-foreground-subtle transition hover:border-border-strong hover:text-foreground"
                    title={t("dashboard:quickReading.actions")}
                    aria-label={t("dashboard:quickReading.actionsFor", {
                      book: book.title,
                    })}
                  >
                    <MoreVertical size={ICON_SIZE} strokeWidth={STROKE_WIDTH} />
                  </button>

                  {actionMenuBookKey === book.key ? (
                    <div className="absolute left-2 top-12 z-20 min-w-44 rounded-sm border border-border-strong bg-surface py-1">
                      <button
                        type="button"
                        onClick={() => {
                          handleRemoveBook(book);
                          setActionMenuBookKey(null);
                        }}
                        className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-destructive transition hover:bg-destructive-muted"
                        aria-label={t("dashboard:quickReading.removeBook", {
                          book: book.title,
                        })}
                      >
                        <Trash2 size={ICON_SIZE} strokeWidth={STROKE_WIDTH} />
                        {t("dashboard:quickReading.removeFromList")}
                      </button>
                      {book.bookId && (
                        <label className="flex items-center justify-between gap-3 border-t border-border px-3 py-2 text-sm text-foreground">
                          {t("dashboard:quickReading.setTotal")}
                          <input
                            type="number"
                            min="1"
                            max="32000"
                            autoFocus
                            defaultValue={bookTotal || ""}
                            onKeyDown={(event) => {
                              if (event.key !== "Enter") return;
                              event.preventDefault();
                              void saveTotal(book, event.currentTarget.value);
                            }}
                            onBlur={(event) => {
                              if (Number(event.currentTarget.value) !== bookTotal) void saveTotal(book, event.currentTarget.value);
                            }}
                            className="h-7 w-20 rounded-sm border border-border-strong bg-background px-2 text-sm text-foreground focus:border-primary"
                          />
                        </label>
                      )}
                    </div>
                  ) : null}
                </div>
                <BookCover src={cover} title={book.title} className="ml-1 h-11 w-8 rounded-[2px]" />
                <div className="min-w-0 ml-2 flex-1">
                  <div className="flex items-baseline gap-2">
                  <div className="min-w-0 flex-1 truncate text-sm font-medium text-foreground" title={book.title}>
                    {book.title}
                  </div>
                  <div className="shrink-0 text-xs tabular-nums text-foreground-subtle">
                    {bookTotal > 0
                      ? `${book.totalPages} / ${bookTotal}`
                      : t("dashboard:quickReading.totalPages", { count: book.totalPages })}{" "}
                    {book.todayPages > 0 && (
                      <span className="font-semibold text-primary">
                        {t("dashboard:quickReading.todayPages", {
                          count: book.todayPages,
                        })}
                      </span>
                    )}
                  </div>
                  </div>
                  {bookTotal > 0 && (
                    <BookProgress read={book.totalPages} week={book.recentPages} today={book.todayPages} total={bookTotal} />
                  )}
                </div>
              </div>

              <input
                data-quick-reading-control
                tabIndex={tabStart}
                type="number"
                inputMode="numeric"
                min="1"
                value={draft.pages}
                onChange={(event) =>
                  updateDraft(book.key, { pages: event.target.value })
                }
                onKeyDown={handleFastKeyDown}
                placeholder={t("dashboard:quickReading.pagesPlaceholder")}
                aria-label={t("dashboard:quickReading.pagesLabel", {
                  book: book.title,
                })}
                className="h-9 w-full rounded-sm border border-border-strong bg-surface-muted/70 px-2 text-sm text-foreground placeholder:text-input-placeholder focus:border-primary"
              />

              <input
                data-quick-reading-control
                tabIndex={tabStart + 1}
                type="number"
                inputMode="numeric"
                min="1"
                value={draft.readingTime}
                onChange={(event) =>
                  updateDraft(book.key, { readingTime: event.target.value })
                }
                onKeyDown={handleFastKeyDown}
                placeholder="min"
                aria-label={t("dashboard:quickReading.minutesLabel", {
                  book: book.title,
                })}
                className="h-9 w-full rounded-sm border border-border-strong bg-surface-muted/70 px-2 text-sm text-foreground placeholder:text-input-placeholder focus:border-primary"
              />

              <button
                data-quick-reading-control
                tabIndex={tabStart + 2}
                type="button"
                onClick={() =>
                  updateDraft(book.key, {
                    dateMode:
                      draft.dateMode === "today" ? "yesterday" : "today",
                  })
                }
                onKeyDown={(event) => {
                  if (event.key === "ArrowUp" || event.key === "ArrowDown") {
                    event.preventDefault();
                    updateDraft(book.key, {
                      dateMode:
                        draft.dateMode === "today" ? "yesterday" : "today",
                    });
                    return;
                  }
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    const target = event.currentTarget;
                    scheduleFocus(() => focusNextQuickControl(target));
                  }
                }}
                className="flex h-9 cursor-pointer items-center gap-1.5 rounded-sm border border-border-strong bg-surface-muted px-2 text-xs font-medium text-foreground transition hover:border-border-strong hover:text-foreground"
                aria-label={t("dashboard:quickReading.dateLabel", {
                  book: book.title,
                })}
                title={
                  draft.dateMode === "today"
                    ? t("dashboard:quickReading.today")
                    : t("dashboard:quickReading.yesterday")
                }
              >
                <CalendarDays size={ICON_SIZE} strokeWidth={STROKE_WIDTH} />
                {draft.dateMode === "today"
                  ? t("dashboard:quickReading.today")
                  : t("dashboard:quickReading.yesterday")}
              </button>

              <div className="relative flex items-center justify-center">
                <button
                  data-quick-reading-control
                  tabIndex={tabStart + 3}
                  type="submit"
                  disabled={!canSubmit}
                  onKeyDown={handleFastKeyDown}
                  className={`flex h-9 w-9 cursor-pointer items-center justify-center gap-1.5 rounded-sm text-xs font-semibold transition ${
                    phase === "error"
                      ? "bg-destructive text-destructive-foreground"
                      : canSubmit
                        ? "bg-primary text-primary-foreground hover:bg-primary-hover"
                        : "cursor-not-allowed bg-surface-muted text-foreground-subtle"
                  }`}
                  title={
                    book.categoryId
                      ? t("dashboard:quickReading.register")
                      : t("dashboard:quickReading.noCategory")
                  }
                >
                  {phase === "sending" ? (
                    <Loader2 size={ICON_SIZE} className="animate-spin" />
                  ) : phase === "success" ? (
                    <motion.div
                      animate={
                        reduceMotion
                          ? { scale: 1 }
                          : { scale: [1, 1.3, 1] }
                      }
                      transition={{ duration: 0.3 }}
                    >
                      <Check size={ICON_SIZE} strokeWidth={STROKE_WIDTH} />
                    </motion.div>
                  ) : phase === "error" ? (
                    <X
                      size={ICON_SIZE}
                      strokeWidth={STROKE_WIDTH}
                      className="text-destructive"
                    />
                  ) : (
                    <Send size={ICON_SIZE} strokeWidth={STROKE_WIDTH} />
                  )}
                </button>
              </div>
            </form>
          );
        })}
      </div>
    </div>
  );
}
