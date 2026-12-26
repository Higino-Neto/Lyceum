import { Check, Copy, FileText, Minus, Move, Trash2 } from "lucide-react";
import { memo, type MouseEvent, type ReactNode } from "react";
import { getSelectionModifiers, type SelectionModifiers } from "./selectionModifiers";
import type { DragEvent } from "react";
import { BookWithThumbnail } from "../../../../types/LibraryTypes";
import {
  formatFileSize,
  formatShortDate,
  getBookFolderLabel,
  getFileTypeLabel,
  getTitleWithoutExtension,
} from "../../utils";
import CoverImage from "../../../../components/CoverImage";
import FormatChips from "./FormatChips";
import { getBookFiles, getFileSelectionState } from "./bookFiles";
import { useLazyThumbnail } from "./useLazyThumbnail";
import { setBookDragImage } from "../../utils/bookDragPreview";
import { useTranslation } from "../../../../i18n";
import { READING_STATUS_LABEL_KEYS } from "../../../../lib/readingStatus";
import type { ListColumnDefinition } from "../../../../features/library/model/listColumns";
import { calculateProgress } from "./progress";
import { areBooksEqual, listRowHeight, type ListRowDensity } from "./bookListLayout";
import { getDisplayRating, getDisplayReadingStatus, getReadingStatusIcon } from "./bookStatus";

interface BookListItemProps {
  book: BookWithThumbnail;
  onOpen: (book: BookWithThumbnail) => void;
  onSync?: (book: BookWithThumbnail, action: "move" | "copy") => void;
  onDelete?: (book: BookWithThumbnail) => void;
  showSyncActions: boolean;
  onClick?: (book: BookWithThumbnail) => void;
  isSelected?: boolean;
  onDragStart?: (fileHash: string) => void;
  onDragMove?: (event: DragEvent<HTMLDivElement>) => void;
  onDragEnd?: () => void;
  selectionMode?: boolean;
  /** Comma-joined hashes of this book's selected files (see getSelectedFilesKey). */
  selectedFilesKey?: string;
  selectedCount?: number;
  onToggleSelection?: (book: BookWithThumbnail, modifiers?: SelectionModifiers) => void;
  onContextSelect?: (book: BookWithThumbnail, modifiers?: SelectionModifiers) => void;
  onToggleFile?: (file: BookWithThumbnail) => void;
  canDropOnBook?: (book: BookWithThumbnail) => boolean;
  onDropOnBook?: (book: BookWithThumbnail, event: DragEvent<HTMLDivElement>) => void;
  /** Visible columns, in display order (memoized by the grid). */
  columns: ListColumnDefinition[];
  gridTemplateColumns: string;
  /** Narrow panes show only the title cell, with a metadata line under it. */
  compact: boolean;
  /** Row size, shared with the grid's P/M/G density control. */
  density?: ListRowDensity;
}

export type { ListRowDensity } from "./bookListLayout";

const THUMB_CLASS: Record<ListRowDensity, string> = {
  compact: "h-8 w-6",
  comfortable: "h-11 w-8",
  large: "h-16 w-11",
};

const EMPTY = "—";

/** How much of the book was read, as a small ring. */
function ProgressRing({ progress }: { progress: number }) {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" fill="none" strokeWidth="3" aria-hidden="true" className="flex-shrink-0 -rotate-90">
      <circle cx="10" cy="10" r="8" className="stroke-border-strong" />
      {progress > 0 && <circle cx="10" cy="10" r="8" pathLength={100} strokeDasharray={`${progress} 100`} className="stroke-primary" />}
    </svg>
  );
}

function MutedText({ children, align }: { children: ReactNode; align?: "start" | "end" }) {
  return (
    <div className={`truncate px-3 py-2 text-xs text-foreground-subtle ${align === "end" ? "text-right tabular-nums" : ""}`}>
      {children}
    </div>
  );
}

function BookListItem({
  book,
  onOpen,
  onSync,
  onDelete,
  showSyncActions,
  onClick,
  isSelected = false,
  onDragStart,
  onDragMove,
  onDragEnd,
  selectionMode = false,
  selectedFilesKey = "",
  selectedCount = 0,
  onToggleSelection,
  onContextSelect,
  onToggleFile,
  canDropOnBook,
  onDropOnBook,
  columns,
  gridTemplateColumns,
  compact,
  density = "comfortable",
}: BookListItemProps) {
  const { t } = useTranslation();
  const { thumbnail, thumbnailRef } = useLazyThumbnail(book);
  const selectionState = getFileSelectionState(book, selectedFilesKey);
  const isChecked = selectionState === "all";
  const isPartial = selectionState === "partial";

  const handleClick = (event: MouseEvent) => {
    const modifiers = getSelectionModifiers(event);
    if (selectionMode || ((modifiers.shiftKey || modifiers.ctrlKey) && onToggleSelection)) {
      onToggleSelection?.(book, modifiers);
      return;
    }

    if (onClick) {
      onClick(book);
    } else {
      onOpen(book);
    }
  };

  const formatBadge = (
    <FormatChips book={book} selectedFilesKey={selectedFilesKey} onToggleFile={onToggleFile} room={compact ? 14 : 6} className={compact ? "shrink-0" : ""} />
  );

  const hasAuthorColumn = columns.some((column) => column.id === "author");
  const subtitle = compact
    ? null
    : density === "large"
      ? [hasAuthorColumn ? null : book.author, book.series ? `${book.series}${book.seriesIndex ? ` #${book.seriesIndex}` : ""}` : null]
          .filter(Boolean)
          .join(" · ")
      : density === "comfortable" && !hasAuthorColumn
        ? book.author
        : null;

  const renderTitleCell = () => (
    <div className={`flex min-w-0 items-center gap-3 px-3 ${density === "compact" ? "py-1" : "py-2"}`}>
      <div
        className={`flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-sm border transition-colors ${
          isChecked || isPartial
            ? "border-primary bg-primary text-primary-foreground"
            : selectionMode
              ? "border-border-strong bg-background text-transparent"
              : "border-transparent text-transparent group-hover:border-border-strong"
        }`}
      >
        {isPartial ? <Minus size={13} /> : <Check size={13} />}
      </div>
      <div ref={thumbnailRef} className={`${THUMB_CLASS[density]} flex-shrink-0 overflow-hidden rounded-sm bg-surface-muted`}>
        {thumbnail ? (
          <CoverImage src={thumbnail} alt="" />
        ) : (
          <div className="flex h-full w-full items-center justify-center">
            <FileText size={16} className="text-foreground-subtle" />
          </div>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p
          className={`min-w-0 truncate font-medium text-foreground ${density === "compact" ? "text-[13px]" : "text-sm"}`}
          title={getTitleWithoutExtension(book.title, book.fileType)}
        >
          {getTitleWithoutExtension(book.title, book.fileType)}
        </p>
        {subtitle && (
          <p className="mt-0.5 min-w-0 truncate text-xs text-foreground-subtle">{subtitle}</p>
        )}
        {compact && (
          <div className="mt-1 flex min-w-0 items-center gap-1.5 text-[11px] text-foreground-subtle">
            {formatBadge}
            <span className="min-w-0 truncate">{book.author || getBookFolderLabel(book.filePath)}</span>
          </div>
        )}
      </div>
    </div>
  );

  const renderCell = (column: ListColumnDefinition): ReactNode => {
    switch (column.id) {
      case "title":
        return renderTitleCell();
      case "author":
        return <MutedText>{book.author || EMPTY}</MutedText>;
      case "series":
        return (
          <MutedText>
            {book.series ? `${book.series}${book.seriesIndex ? ` #${book.seriesIndex}` : ""}` : EMPTY}
          </MutedText>
        );
      case "format":
        return getBookFiles(book).length > 1
          ? <div className="min-w-0 px-2">{formatBadge}</div>
          : <MutedText>{getFileTypeLabel(book.fileType, book.filePath).toUpperCase()}</MutedText>;
      case "pages":
        return (
          <MutedText align="end">
            {book.numPages > 0 ? book.numPages : EMPTY}
          </MutedText>
        );
      case "progress": {
        if (book.numPages <= 0) return <MutedText>{EMPTY}</MutedText>;
        const progress = Math.round(calculateProgress(book));
        return (
          <div className="flex min-w-0 items-center gap-2 px-3 py-2 text-xs tabular-nums text-foreground-muted">
            <ProgressRing progress={progress} />
            <span className="truncate">{progress >= 100 ? t("library:list.read") : progress > 0 ? `${progress}%` : ""}</span>
          </div>
        );
      }
      case "status": {
        const status = getDisplayReadingStatus(book);
        const icon = getReadingStatusIcon(status);
        return (
          <div className="flex min-w-0 items-center gap-1.5 px-3 py-2 text-xs text-foreground-muted">
            {icon && <icon.Icon size={14} className={`shrink-0 ${icon.color}`} />}
            <span className="truncate">{t(READING_STATUS_LABEL_KEYS[status])}</span>
          </div>
        );
      }
      case "rating": {
        const rating = getDisplayRating(book);
        return <MutedText align="end">{rating > 0 ? `${rating.toFixed(1)}/10` : EMPTY}</MutedText>;
      }
      case "size":
        return <MutedText align="end">{formatFileSize(book.fileSize)}</MutedText>;
      case "folder":
        return <MutedText>{getBookFolderLabel(book.filePath)}</MutedText>;
      case "added":
        return <MutedText>{formatShortDate(book.importedAt || book.createdAt)}</MutedText>;
      case "lastOpened":
        return <MutedText>{formatShortDate(book.lastOpenedAt || book.createdAt)}</MutedText>;
      case "publisher":
        return <MutedText>{book.publisher || EMPTY}</MutedText>;
      case "language":
        return <MutedText>{book.language ? book.language.toUpperCase() : EMPTY}</MutedText>;
      case "published":
        return <MutedText>{book.publishDate ? book.publishDate.slice(0, 10) : EMPTY}</MutedText>;
      case "isbn":
        return <MutedText>{book.isbn || EMPTY}</MutedText>;
      default:
        return null;
    }
  };

  return (
    <div
      onClick={handleClick}
      onDoubleClick={(event) => {
        if (selectionMode || event.shiftKey || event.ctrlKey || event.metaKey) return;
        onOpen(book);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        onContextSelect?.(book, getSelectionModifiers(e));
      }}
      role="row"
      aria-selected={isSelected || isChecked}
      className={`group grid cursor-pointer items-center overflow-hidden rounded-md transition-colors duration-100 ${
        isChecked || isPartial
          ? "bg-primary-muted"
          : isSelected
            ? "bg-surface-muted ring-1 ring-inset ring-primary"
            : "hover:bg-surface-muted/60"
      }`}
      style={{ gridTemplateColumns, height: listRowHeight(density, compact) }}
      draggable={!selectionMode || isChecked || isPartial}
      onDragStartCapture={(e) => {
        if (selectionMode && !isChecked && !isPartial) {
          e.preventDefault();
          return;
        }
        e.dataTransfer.effectAllowed = "copyMove";
        e.dataTransfer.setData("application/x-lyceum-book", book.fileHash);
        setBookDragImage(e.dataTransfer, Math.max(1, selectedCount));
        onDragStart?.(book.fileHash);
      }}
      onDrag={onDragMove}
      onDragEndCapture={() => onDragEnd?.()}
      onDragOver={(event) => {
        if (!canDropOnBook?.(book)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
      }}
      onDrop={(event) => {
        if (!canDropOnBook?.(book)) return;
        event.preventDefault();
        event.stopPropagation();
        onDropOnBook?.(book, event);
      }}
    >
      {(compact ? columns.slice(0, 1) : columns).map((column) => (
        <div key={column.id} className="min-w-0">
          {renderCell(column)}
        </div>
      ))}

      <div className="flex justify-end gap-1 px-2">
        {showSyncActions && onSync && (
          <>
            <button
              onClick={(e) => {
                e.stopPropagation();
                onSync(book, "move");
              }}
              className="cursor-pointer rounded p-2 hover:bg-surface-muted"
              title={t("library:list.moveToLibrary")}
            >
              <Move size={15} className="text-foreground-muted" />
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                onSync(book, "copy");
              }}
              className="cursor-pointer rounded p-2 hover:bg-surface-muted"
              title={t("library:list.copyToLibrary")}
            >
              <Copy size={15} className="text-foreground-muted" />
            </button>
          </>
        )}
        {onDelete && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onDelete(book);
            }}
            className="cursor-pointer rounded p-2 hover:bg-destructive-muted"
            title={t("library:list.remove")}
          >
            <Trash2 size={15} className="text-destructive" />
          </button>
        )}
      </div>
    </div>
  );
}


export default memo(BookListItem, (previous, next) => (
  areBooksEqual(previous.book, next.book) &&
  previous.showSyncActions === next.showSyncActions &&
  previous.isSelected === next.isSelected &&
  previous.selectionMode === next.selectionMode &&
  previous.selectedFilesKey === next.selectedFilesKey &&
  previous.onToggleFile === next.onToggleFile &&
  previous.selectedCount === next.selectedCount &&
  previous.gridTemplateColumns === next.gridTemplateColumns &&
  previous.columns === next.columns &&
  previous.compact === next.compact &&
  previous.density === next.density &&
  previous.canDropOnBook === next.canDropOnBook &&
  previous.onDropOnBook === next.onDropOnBook
));
