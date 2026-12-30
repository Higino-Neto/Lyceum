import { memo, type ReactNode } from "react";
import {
  formatFileSize,
  formatShortDate,
  getBookFolderLabel,
  getFileTypeLabel,
  getTitleWithoutExtension,
} from "../../utils";
import CoverImage from "../../../../components/CoverImage";
import FormatChips from "./FormatChips";
import { getBookFiles } from "./bookFiles";
import OwnedMark from "./OwnedMark";
import SelectionCheck from "./SelectionCheck";
import { areItemsEqual, useBookItem, type BookItemProps } from "./useBookItem";
import { useLazyThumbnail } from "./useLazyThumbnail";
import { useTranslation } from "../../../../i18n";
import { READING_STATUS_LABEL_KEYS } from "../../../../lib/readingStatus";
import type { ListColumnDefinition } from "../../../../features/library/model/listColumns";
import { calculateProgress } from "./progress";
import { listRowHeight, type ListRowDensity } from "./bookListLayout";
import { getDisplayRating, getDisplayReadingStatus, getReadingStatusIcon } from "./bookStatus";

interface BookListItemProps extends BookItemProps {
  /** Visible columns, in display order (memoized by the grid). */
  columns: ListColumnDefinition[];
  gridTemplateColumns: string;
  /** Narrow panes show only the title cell, with a metadata line under it. */
  compact: boolean;
  /** Row size, shared with the grid's P/M/G density control. */
  density?: ListRowDensity;
  /** Letters that fit in the column of formats. */
  formatRoom?: number;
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

function BookListItem({ columns, gridTemplateColumns, compact, density = "comfortable", formatRoom = 6, ...item }: BookListItemProps) {
  const { book, framed, owned, selectedFilesKey = "", onSelectFile } = item;
  const { t } = useTranslation();
  const cover = useLazyThumbnail(book);
  const { picked, partial, dimmed, toggle, handlers } = useBookItem(item);

  const formatBadge = (
    <FormatChips book={book} selectedFilesKey={selectedFilesKey} onSelectFile={onSelectFile} room={compact ? 14 : formatRoom} className={compact ? "shrink-0" : ""} />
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
      <SelectionCheck picked={picked} partial={partial} onToggle={toggle} size={13} />
      <div className={`${THUMB_CLASS[density]} flex-shrink-0 overflow-hidden rounded-sm bg-surface-muted`}>
        <CoverImage src={cover} alt="" />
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
      {owned && <OwnedMark />}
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
      {...handlers}
      role="row"
      className={`group grid cursor-pointer items-center overflow-hidden rounded-md transition-colors duration-100 ${dimmed} ${
        picked ? "bg-primary-muted" : "hover:bg-surface-muted/60"
      } ${framed ? "ring-1 ring-inset ring-primary" : ""}`}
      style={{ gridTemplateColumns, height: listRowHeight(density, compact) }}
    >
      {(compact ? columns.slice(0, 1) : columns).map((column) => (
        <div key={column.id} className="min-w-0">
          {renderCell(column)}
        </div>
      ))}
    </div>
  );
}

export default memo(BookListItem, (previous, next) =>
  areItemsEqual(previous, next, "gridTemplateColumns", "columns", "compact", "density", "formatRoom"));
