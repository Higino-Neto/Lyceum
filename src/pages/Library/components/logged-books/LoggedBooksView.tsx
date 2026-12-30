import { useMemo, useState } from "react";
import { ArrowUp, ChevronRight, GitMerge, Loader2, MoveRight, Search, Trash2, X } from "lucide-react";
import { sortLibraryBooks } from "../../../../components/library/libraryPickerFilters";
import ContextMenu from "../../../../components/ui/ContextMenu";
import CoverImage from "../../../../components/CoverImage";
import { Segments } from "../../../../components/ui/Segments";
import { normalizeText } from "../../../../features/library/model/search";
import { loggedAsBook, loggedHash, loggedIdOf } from "../../../../features/reading-log/loggedAsBook";
import type { ReadingTotals } from "../../../../features/reading-log/useLoggedBooks";
import { useTranslation } from "../../../../i18n";
import type { BookWithThumbnail, DocumentRecord } from "../../../../types/LibraryTypes";
import { getFileTypeLabel, getTitleWithoutExtension } from "../../utils";
import BookGrid, { type GridDensity, type LibraryViewMode } from "../BookGrid";
import { useLazyThumbnail } from "../BookGrid/useLazyThumbnail";
import { SortSelect, type SortOption } from "../FilterBar";
import type { LoggedBookActions, LoggedEntry } from "./useLoggedBookActions";

type Place = "all" | "outside" | "inside";

interface LoggedBooksViewProps {
  actions: LoggedBookActions;
  search: string;
  sort: SortOption;
  onSortChange: (sort: SortOption) => void;
  viewMode: LibraryViewMode;
  gridDensity: GridDensity;
  onZoomStep: (step: 1 | -1) => void;
  selectedId: string | null;
  selectedHash: string | null;
  onSelect: (entry: LoggedEntry) => void;
  onSelectFile: (file: DocumentRecord) => void;
  onOpenFile: (file: DocumentRecord) => void;
  /** Back to the root of the library. */
  onLeave: () => void;
}

/**
 * Every book of the reading log, in the views of the library and with their
 * settings: the ones that are files of it and the ones that are not, after the
 * ones that probably are and can be joined.
 */
export default function LoggedBooksView({ actions, search, sort, onSortChange, viewMode, gridDensity, onZoomStep, selectedId, selectedHash, onSelect, onSelectFile, onOpenFile, onLeave }: LoggedBooksViewProps) {
  const { t } = useTranslation();
  const { external, linked, suggestions, totals } = actions;
  const [place, setPlace] = useState<Place>("all");
  const [menu, setMenu] = useState<{ x: number; y: number; entry: LoggedEntry } | null>(null);

  const wanted = normalizeText(search);
  const books = useMemo(() => {
    const found = (book: BookWithThumbnail) => !wanted || normalizeText(`${book.title} ${book.author ?? ""}`).includes(wanted);
    const outside = place === "inside" ? [] : external.map(({ book }, index) => loggedAsBook(book, totals.get(book.id), index));
    const inside = place === "outside" ? [] : linked.map(({ book, file }, index) => loggedAsBook(book, totals.get(book.id), index, file));
    return sortLibraryBooks([...outside, ...inside].filter(found), sort);
  }, [external, linked, place, sort, totals, wanted]);
  const suggested = useMemo(() => suggestions.filter(({ book }) => !wanted || normalizeText(`${book.title} ${book.author ?? ""}`).includes(wanted)), [suggestions, wanted]);

  const entryOf = (book: BookWithThumbnail) => external.find((entry) => entry.book.id === loggedIdOf(book.fileHash));
  const fileOf = (fileHash: string | undefined) => linked.find((item) => item.file.fileHash === fileHash)?.file;
  const select = (book: BookWithThumbnail) => {
    const entry = entryOf(book);
    const file = fileOf(book.fileHash);
    if (entry) onSelect(entry);
    else if (file) onSelectFile(file);
  };
  const selected = selectedId ? loggedHash(selectedId) : selectedHash;
  const selectedHashes = useMemo(() => new Set(selected ? [selected] : []), [selected]);

  return (
    <>
      <div className="mb-2 flex min-w-0 flex-shrink-0 flex-wrap items-center gap-2">
        <nav aria-label={t("library:folderTree.path")} className="mr-auto flex min-w-0 items-center gap-0.5 text-xs">
          <button type="button" onClick={onLeave} title={t("library:folderTree.upOneLevel")} aria-label={t("library:folderTree.upOneLevel")} className="mr-1 flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-sm text-foreground-subtle transition-colors hover:bg-surface-muted hover:text-foreground">
            <ArrowUp size={14} />
          </button>
          <button type="button" onClick={onLeave} className="cursor-pointer rounded-sm px-1.5 py-1 text-foreground-subtle transition-colors hover:bg-surface-muted hover:text-foreground">{t("library:folders.root")}</button>
          <ChevronRight size={12} className="mx-0.5 shrink-0 text-foreground-subtle" aria-hidden />
          <span aria-current="page" className="truncate px-1.5 py-1 font-medium text-foreground">{t("library:external.title")}</span>
        </nav>
        <Segments<Place>
          value={place}
          onChange={setPlace}
          label={t("library:external.title")}
          className="shrink-0 [&>button]:flex-auto"
          items={[
            { value: "all", label: `${t("common:fields.all")} ${external.length + linked.length}` },
            { value: "outside", label: `${t("library:external.outside")} ${external.length}` },
            { value: "inside", label: `${t("library:external.inside")} ${linked.length}` },
          ]}
        />
        <SortSelect value={sort} onChange={onSortChange} />
      </div>
      {actions.isLoading ? (
        <div className="grid h-40 place-items-center text-foreground-subtle"><Loader2 size={20} className="animate-spin" /></div>
      ) : (
        <BookGrid
          books={books}
          viewMode={viewMode}
          gridDensity={gridDensity}
          sort={sort}
          onSortChange={(next) => onSortChange(next as SortOption)}
          selectedHashes={selectedHashes}
          onSelect={select}
          onOpen={(_path, fileHash) => {
            const file = fileOf(fileHash);
            if (file) onOpenFile(file);
          }}
          onContextSelect={(book, modifiers) => {
            select(book);
            const entry = entryOf(book);
            if (entry) setMenu({ x: modifiers?.x ?? 0, y: modifiers?.y ?? 0, entry });
          }}
          onZoomStep={onZoomStep}
          emptyContent={<p className="py-16 text-center text-sm text-foreground-subtle">{t("library:list.noResults")}</p>}
          topContent={suggested.length > 0 && place !== "inside" ? (
            <section className="mb-4">
              <h2 className="mb-2 flex items-center gap-1.5 text-xs font-medium text-foreground-subtle">
                <GitMerge size={14} aria-hidden />
                {t("library:external.suggestions")}
                <span className="rounded-sm bg-surface-muted px-1.5 py-0.5 tabular-nums">{suggested.length}</span>
              </h2>
              <ul className="max-h-56 divide-y divide-border overflow-y-auto rounded-sm border border-border bg-surface">
                {suggested.map((entry) => (
                  <SuggestionRow key={entry.book.id} entry={entry} totals={totals.get(entry.book.id)} actions={actions} />
                ))}
              </ul>
            </section>
          ) : undefined}
        />
      )}
      {menu && (
        <ContextMenu
          key={`${menu.x}:${menu.y}`}
          x={menu.x}
          y={menu.y}
          label={menu.entry.book.title}
          title={menu.entry.book.title}
          entries={[
            { id: "pick", label: t("library:external.pickHint"), icon: <Search size={14} />, onSelect: () => actions.pick(menu.entry) },
            "separator",
            { id: "delete", label: t("library:external.deleteBook"), icon: <Trash2 size={14} />, danger: true, onSelect: () => actions.askDelete(menu.entry) },
          ]}
          onClose={() => setMenu(null)}
        />
      )}
    </>
  );
}

function SuggestionRow({ entry, totals, actions }: { entry: LoggedEntry; totals: ReadingTotals | undefined; actions: LoggedBookActions }) {
  const { t } = useTranslation();
  const match = entry.match!;
  const cover = useLazyThumbnail(match as unknown as BookWithThumbnail);
  return (
    <li className="flex items-center gap-3 px-3 py-2">
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs text-foreground">{entry.book.title}</p>
        <p className="text-[11px] tabular-nums text-foreground-subtle">{t("library:external.logged", { count: totals?.pages ?? 0 })}</p>
      </div>
      <MoveRight size={14} className="shrink-0 text-foreground-subtle" aria-hidden />
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <span className="h-10 w-7 shrink-0 overflow-hidden rounded-sm bg-surface-muted"><CoverImage src={cover} alt="" /></span>
        <div className="min-w-0">
          <p className="truncate text-xs text-foreground">{getTitleWithoutExtension(match.title, match.fileType)}</p>
          <p className="truncate text-[11px] uppercase text-foreground-subtle">{getFileTypeLabel(match.fileType, match.filePath)}</p>
        </div>
      </div>
      <button type="button" disabled={actions.busyId !== null} onClick={() => actions.askMerge(entry, match)} className="flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-sm bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50">
        <GitMerge size={14} aria-hidden />
        {t("library:external.merge")}
      </button>
      <button type="button" onClick={() => actions.dismiss(entry)} title={t("library:external.notSame")} aria-label={`${t("library:external.notSame")}: ${entry.book.title}`} className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-sm text-foreground-subtle hover:bg-surface-muted hover:text-foreground">
        <X size={14} />
      </button>
    </li>
  );
}
