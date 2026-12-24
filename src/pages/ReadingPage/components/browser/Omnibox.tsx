import { Keys } from "../../../../components/ui/Tip";
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRightLeft, Columns2, CornerDownLeft, FileUp, Globe, Search, SquarePlus, type LucideIcon } from "lucide-react";
import { useTabContext, type OpenDisposition } from "../../../../contexts/TabContext";
import { fetchAllLibraryBooks } from "../../../../components/library/fetchAllLibraryBooks";
import { fuzzyRank } from "../../../../core/shared/fuzzySearch";
import { parseWebLinkInput } from "../../../../core/reader/webLinks";
import { resolveLibraryBook } from "../../../../features/library/openLibraryBook";
import { bookLocation, webLocation } from "../../../../features/reader-tabs/model/locations";
import { useTranslation } from "../../../../i18n";
import type { BookWithThumbnail } from "../../../../types/LibraryTypes";
import type { DocumentTab } from "../../../../types/DocumentTab";
import { tabIcon, tabTitle } from "./tabVisuals";
import { LIBRARY_BOOKS_QUERY_KEY } from "./libraryBooksQuery";

type SuggestionGroup = "links" | "tabs" | "books" | "recent" | "actions";

interface Suggestion {
  id: string;
  group: SuggestionGroup;
  title: string;
  subtitle?: string;
  Icon: LucideIcon;
  /** Shown on the right of the active row (e.g. "Switch to tab"). */
  badge?: string;
  run: (disposition: OpenDisposition) => void | Promise<unknown>;
}

const GROUP_ORDER: SuggestionGroup[] = ["links", "tabs", "books", "recent", "actions"];

export interface OmniboxHandle {
  focus: () => void;
}

interface OmniboxProps {
  /** Tab the omnibox acts on (the focused pane). */
  tab: DocumentTab | null;
  onOpenFile: () => void;
}

function useLibraryBooks(enabled: boolean) {
  const available = typeof window !== "undefined" && Boolean(window.api?.listBooks);
  return useQuery({
    queryKey: LIBRARY_BOOKS_QUERY_KEY,
    queryFn: fetchAllLibraryBooks,
    enabled: enabled && available,
    staleTime: 60_000,
  });
}

function dispositionFor(event: { altKey: boolean; shiftKey: boolean; metaKey?: boolean; ctrlKey?: boolean }): OpenDisposition {
  if (event.shiftKey) return "split";
  if (event.altKey || event.metaKey || event.ctrlKey) return "new";
  return "current";
}

/**
 * The address bar of the reading browser: searches open tabs and the
 * library, recognizes links/DOIs/arXiv ids, and opens results in the
 * current tab, a new tab or a split.
 */
const Omnibox = forwardRef<OmniboxHandle, OmniboxProps>(function Omnibox({ tab, onOpenFile }, ref) {
  const { t } = useTranslation();
  const { tabs, openLocation, setActiveTab, splitTab } = useTabContext();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const [focused, setFocused] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const booksQuery = useLibraryBooks(focused);

  const currentLabel = tab ? (tab.kind === "web" ? tab.url ?? "" : tab.kind === "book" ? tabTitle(tab, "") : tab.kind === "notes" ? t("notes:notebook.title") : "") : "";

  useImperativeHandle(ref, () => ({
    focus: () => {
      inputRef.current?.focus();
      inputRef.current?.select();
    },
  }), []);

  // A fresh new tab is for typing: focus the omnibox right away.
  useEffect(() => {
    if (tab?.kind === "newtab" && tab.back.length === 0) {
      window.requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [tab?.id, tab?.kind, tab?.back.length]);

  // A book that takes the place of the new tab is what the reader came for: the search gives way.
  const kind = tab?.kind;
  const previousKind = useRef(kind);
  useEffect(() => {
    if (previousKind.current === "newtab" && kind && kind !== "newtab") inputRef.current?.blur();
    previousKind.current = kind;
  }, [kind]);

  const openBook = useCallback(async (book: BookWithThumbnail, disposition: OpenDisposition) => {
    const launch = await resolveLibraryBook(book);
    if (!launch) return;
    openLocation(
      bookLocation(launch.fileHash, launch.fileName, launch.fileType, { filePath: launch.filePath, source: "library" }),
      { disposition, tabId: tab?.id, buffer: launch.fileBuffer },
    );
  }, [openLocation, tab?.id]);

  const suggestions = useMemo<Suggestion[]>(() => {
    const trimmed = query.trim();
    const books = booksQuery.data ?? [];
    const results: Suggestion[] = [];

    const link = parseWebLinkInput(trimmed);
    if (link) {
      results.push({
        id: `link:${link.url}`,
        group: "links",
        title: link.kind === "doi"
          ? t("tabs:omnibox.openDoi", { doi: link.doi })
          : link.kind === "arxiv"
            ? t("tabs:omnibox.openArxiv", { id: link.id })
            : link.url,
        subtitle: link.kind === "url" ? t("tabs:omnibox.openLink") : link.url,
        Icon: Globe,
        run: (disposition) => {
          openLocation(webLocation(link.url), { disposition, tabId: tab?.id });
        },
      });
    }

    const bookSuggestion = (book: BookWithThumbnail, group: SuggestionGroup): Suggestion => ({
      id: `${group}:${book.fileHash}`,
      group,
      title: book.title,
      subtitle: [book.author, book.fileType?.toUpperCase()].filter(Boolean).join(" · "),
      Icon: tabIcon({ kind: "book", fileType: book.fileType === "epub" ? "epub" : "pdf" }),
      run: (disposition) => openBook(book, disposition),
    });

    const otherTabs = tabs.filter((candidate) => candidate.id !== tab?.id && candidate.kind !== "newtab");
    const tabSuggestion = (candidate: DocumentTab): Suggestion => ({
      id: `tab:${candidate.id}`,
      group: "tabs",
      title: tabTitle(candidate, t("tabs:newTab"), t("notes:notebook.title")),
      subtitle: candidate.kind === "web" ? candidate.url : undefined,
      Icon: tabIcon(candidate),
      badge: t("tabs:omnibox.switchToTab"),
      run: (disposition) => (disposition === "split" && tab ? splitTab(candidate.id, "right") : setActiveTab(candidate.id)),
    });

    if (!trimmed) {
      const openHashes = new Set(tabs.map((candidate) => candidate.fileHash));
      const recent = books
        .filter((book) => book.lastOpenedAt && !openHashes.has(book.fileHash))
        .sort((left, right) => new Date(right.lastOpenedAt).getTime() - new Date(left.lastOpenedAt).getTime())
        .slice(0, 6);
      results.push(...recent.map((book) => bookSuggestion(book, "recent")));
    } else if (!link) {
      results.push(...fuzzyRank(otherTabs, trimmed, (candidate) => [
        { value: candidate.fileName, weight: 3 },
        { value: candidate.url, weight: 1 },
      ], 4).map(({ item }) => tabSuggestion(item)));

      const openHashes = new Set(tabs.map((candidate) => candidate.fileHash));
      results.push(...fuzzyRank(books.filter((book) => !openHashes.has(book.fileHash)), trimmed, (book) => [
        { value: book.title, weight: 3 },
        { value: book.author, weight: 2 },
        { value: book.series, weight: 1.5 },
        { value: book.fileName, weight: 1 },
      ], 8).map(({ item }) => bookSuggestion(item, "books")));
    }

    results.push({
      id: "action:open-file",
      group: "actions",
      title: t("tabs:openFile"),
      subtitle: "Ctrl+O",
      Icon: FileUp,
      run: () => onOpenFile(),
    });

    return GROUP_ORDER.flatMap((group) => results.filter((item) => item.group === group));
  }, [booksQuery.data, onOpenFile, openBook, openLocation, query, setActiveTab, splitTab, t, tab, tabs]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`)?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  const close = () => {
    setFocused(false);
    setQuery("");
    inputRef.current?.blur();
  };

  const run = (item: Suggestion | undefined, disposition: OpenDisposition) => {
    if (!item) return;
    close();
    void item.run(disposition);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((index) => Math.min(suggestions.length - 1, index + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => Math.max(0, index - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      run(suggestions[activeIndex], dispositionFor(event));
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  };

  const showList = focused;
  let lastGroup: SuggestionGroup | null = null;

  return (
    <div className="relative min-w-0 flex-1">
      <div
        className={[
          "flex h-8 items-center gap-2 rounded-md px-3 transition-colors",
          focused ? "bg-background ring-1 ring-primary" : "bg-surface-muted hover:bg-border",
        ].join(" ")}
        onMouseDown={(event) => {
          if (event.target !== inputRef.current) {
            event.preventDefault();
            inputRef.current?.focus();
          }
        }}
      >
        <Search size={14} className="flex-shrink-0 text-foreground-subtle" />
        <input
          ref={inputRef}
          value={focused ? query : currentLabel}
          onChange={(event) => setQuery(event.target.value)}
          onFocus={(event) => {
            setFocused(true);
            setQuery(currentLabel);
            const input = event.currentTarget;
            window.requestAnimationFrame(() => input.select());
          }}
          onBlur={() => {
            setFocused(false);
            setQuery("");
          }}
          onKeyDown={onKeyDown}
          placeholder={t("tabs:omnibox.placeholder")}
          aria-label={t("tabs:omnibox.ariaLabel")}
          role="combobox"
          aria-expanded={showList}
          aria-controls="reader-omnibox-results"
          aria-activedescendant={showList && suggestions[activeIndex] ? `omnibox-${activeIndex}` : undefined}
          spellCheck={false}
          className="h-full min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-input-placeholder"
        />
      </div>

      {showList && (
        <div
          ref={listRef}
          id="reader-omnibox-results"
          role="listbox"
          // Keep focus in the input while clicking a row.
          onMouseDown={(event) => event.preventDefault()}
          className="absolute left-0 right-0 top-full z-[70] mt-1 max-h-[60vh] overflow-y-auto rounded-md border border-border-strong bg-surface py-1"
        >
          {suggestions.map((item, index) => {
            const header = item.group !== lastGroup ? item.group : null;
            lastGroup = item.group;
            const active = index === activeIndex;
            return (
              <div key={item.id}>
                {header && header !== "links" && (
                  <p className="px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wide text-foreground-subtle">
                    {t(`tabs:omnibox.groups.${header}`)}
                  </p>
                )}
                <button
                  type="button"
                  id={`omnibox-${index}`}
                  data-index={index}
                  role="option"
                  aria-selected={active}
                  onMouseMove={() => setActiveIndex(index)}
                  onClick={(event) => run(item, dispositionFor(event))}
                  className={`flex w-full items-center gap-3 px-3 py-1.5 text-left transition-colors ${active ? "bg-surface-muted" : ""}`}
                >
                  <item.Icon size={15} className={active ? "flex-shrink-0 text-primary" : "flex-shrink-0 text-foreground-subtle"} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] text-foreground">{item.title}</span>
                    {item.subtitle && <span className="block truncate text-[11px] text-foreground-subtle">{item.subtitle}</span>}
                  </span>
                  {item.badge && (
                    <span className="flex flex-shrink-0 items-center gap-1 text-[11px] text-foreground-subtle">
                      <ArrowRightLeft size={12} />
                      {item.badge}
                    </span>
                  )}
                  {active && !item.badge && <CornerDownLeft size={13} className="flex-shrink-0 text-foreground-subtle" />}
                </button>
              </div>
            );
          })}
          {query.trim() && !parseWebLinkInput(query) && !suggestions.some((item) => item.group === "books" || item.group === "tabs") && !booksQuery.isLoading && (
            <p className="px-3 py-2 text-[12px] text-foreground-subtle">{t("tabs:omnibox.noResults", { query: query.trim() })}</p>
          )}
          {/* Where Enter opens, as keys and icons (the sentence is the accessible label and the shortcut sheet). */}
          <p className="mt-1 flex items-center gap-3 border-t border-border px-3 pt-1.5 text-foreground-subtle" aria-label={t("tabs:omnibox.hint")}>
            <span className="inline-flex items-center gap-1"><Keys keys={["Enter"]} /><CornerDownLeft size={12} /></span>
            <span className="inline-flex items-center gap-1"><Keys keys={["Alt", "Enter"]} /><SquarePlus size={12} /></span>
            <span className="inline-flex items-center gap-1"><Keys keys={["Shift", "Enter"]} /><Columns2 size={12} /></span>
          </p>
        </div>
      )}
    </div>
  );
});

export default Omnibox;
