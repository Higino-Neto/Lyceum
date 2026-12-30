import { AlertTriangle, Star } from "lucide-react";
import { memo } from "react";
import {
  formatPageCount,
  getBookFolderLabel,
  getTitleWithoutExtension,
} from "../../utils";
import CoverImage from "../../../../components/CoverImage";
import FormatChips from "./FormatChips";
import OwnedMark from "./OwnedMark";
import SelectionCheck from "./SelectionCheck";
import { areItemsEqual, useBookItem, type BookItemProps } from "./useBookItem";
import { useLazyThumbnail } from "./useLazyThumbnail";
import { useTranslation } from "../../../../i18n";
import { READING_STATUS_LABEL_KEYS } from "../../../../lib/readingStatus";
import { getDisplayRating, getDisplayReadingStatus, getReadingStatusIcon } from "./bookStatus";

function BookCard(item: BookItemProps) {
  const { book, framed, owned, selectedFilesKey = "", onSelectFile } = item;
  const { t } = useTranslation();
  const cover = useLazyThumbnail(book);
  const { picked, partial, dimmed, toggle, handlers } = useBookItem(item);

  const effectiveStatus = getDisplayReadingStatus(book);
  const bookScore = getDisplayRating(book);
  const statusIcon = getReadingStatusIcon(effectiveStatus);
  const showScore = effectiveStatus === "read" && bookScore > 0;

  return (
    <div
      {...handlers}
      className={`group relative flex cursor-pointer flex-col gap-3 rounded-sm p-2 transition-colors duration-100 ${dimmed} ${
        picked ? "bg-primary-muted" : "bg-surface hover:bg-surface-muted/60"
      } ${framed ? "ring-1 ring-inset ring-primary" : ""}`}
    >
      <SelectionCheck picked={picked} partial={partial} onToggle={toggle} className="absolute right-3 top-3 z-30" />

      <div className="relative aspect-[2/3] overflow-hidden rounded-sm border border-border bg-surface">
        <CoverImage src={cover} alt={book.title} />

        {book.processingStatus === "processing" && (
          <div className="absolute inset-0 bg-backdrop flex items-center justify-center">
            <div className="w-6 h-6 border-2 border-border border-t-transparent rounded-full animate-spin" />
          </div>
        )}
        {statusIcon && (
          <div className="absolute top-1.5 left-1.5 z-20 rounded-md bg-overlay p-1 border border-border/80 shadow-md" title={t(READING_STATUS_LABEL_KEYS[effectiveStatus])}>
            <statusIcon.Icon size={16} className={`${statusIcon.color} drop-shadow-sm`} />
          </div>
        )}
        {owned && <OwnedMark className="absolute bottom-1.5 left-1.5 z-20 rounded-full bg-overlay p-0.5 shadow-md" />}
        {showScore && (
          <div className="absolute bottom-1.5 right-1.5 z-20 flex items-center gap-1 rounded-sm border border-border/80 bg-overlay px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-foreground shadow-md">
            <Star size={11} className="fill-current text-warning" aria-hidden />
            {Number(bookScore).toFixed(1)}
          </div>
        )}
        {book.processingStatus === "failed" && (
          <div className="absolute top-1.5 left-1.5 z-20" title={t("library:toasts.corruptedFile")}>
            <AlertTriangle size={15} className="text-warning drop-shadow-sm" />
          </div>
        )}
      </div>

      <div className="flex h-[72px] flex-col">
        <p className="text-xs leading-4 text-foreground line-clamp-2">
          {getTitleWithoutExtension(book.title, book.fileType)}
        </p>
        <p className="mt-1 truncate text-xs text-foreground-subtle">
          {book.filePath ? getBookFolderLabel(book.filePath) : book.author}
        </p>
        {/* The page count yields space first; chips never wrap out of the card. */}
        <div className="mt-auto flex min-w-0 items-end justify-between gap-2 overflow-hidden pt-2 text-[11px] text-foreground-subtle">
          <span className="min-w-0 flex-1 truncate">{book.numPages ? formatPageCount(book.numPages) : null}</span>
          <FormatChips
            book={book}
            selectedFilesKey={selectedFilesKey}
            onSelectFile={onSelectFile}
            className="shrink-0 justify-end"
          />
        </div>
      </div>
    </div>
  );
}

export default memo(BookCard, (previous, next) => areItemsEqual(previous, next));
