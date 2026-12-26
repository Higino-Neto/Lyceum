import { Check, FileText, Minus } from "lucide-react";
import { memo, type DragEvent, type MouseEvent } from "react";
import { useTranslation } from "../../../../i18n";
import { READING_STATUS_LABEL_KEYS } from "../../../../lib/readingStatus";
import type { BookWithThumbnail } from "../../../../types/LibraryTypes";
import { getBookFolderLabel, getTitleWithoutExtension } from "../../utils";
import { setBookDragImage } from "../../utils/bookDragPreview";
import { getFileSelectionState } from "./bookFiles";
import { areBooksEqual } from "./bookListLayout";
import { getDisplayReadingStatus, getReadingStatusIcon } from "./bookStatus";
import CoverImage from "../../../../components/CoverImage";
import FormatChips from "./FormatChips";
import { getSelectionModifiers, type SelectionModifiers } from "./selectionModifiers";
import { useLazyThumbnail } from "./useLazyThumbnail";

interface BookTileProps {
  book: BookWithThumbnail;
  onOpen: (book: BookWithThumbnail) => void;
  onClick?: (book: BookWithThumbnail) => void;
  isSelected?: boolean;
  onDragStart?: (fileHash: string) => void;
  onDragMove?: (event: DragEvent<HTMLDivElement>) => void;
  onDragEnd?: () => void;
  selectionMode?: boolean;
  selectedFilesKey?: string;
  selectedCount?: number;
  onToggleSelection?: (book: BookWithThumbnail, modifiers?: SelectionModifiers) => void;
  onContextSelect?: (book: BookWithThumbnail, modifiers?: SelectionModifiers) => void;
  onToggleFile?: (file: BookWithThumbnail) => void;
  canDropOnBook?: (book: BookWithThumbnail) => boolean;
  onDropOnBook?: (book: BookWithThumbnail, event: DragEvent<HTMLDivElement>) => void;
}

/** A small cover with the text beside it: more books on screen than the grid. */
function BookTile({
  book,
  onOpen,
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
}: BookTileProps) {
  const { t } = useTranslation();
  const { thumbnail, thumbnailRef } = useLazyThumbnail(book);
  const selection = getFileSelectionState(book, selectedFilesKey);
  const picked = selection === "all" || selection === "partial";
  const status = getDisplayReadingStatus(book);
  const icon = getReadingStatusIcon(status);

  const handleClick = (event: MouseEvent) => {
    const modifiers = getSelectionModifiers(event);
    if (selectionMode || ((modifiers.shiftKey || modifiers.ctrlKey) && onToggleSelection)) onToggleSelection?.(book, modifiers);
    else (onClick ?? onOpen)(book);
  };

  return (
    <div
      onClick={handleClick}
      onDoubleClick={(event) => {
        if (!selectionMode && !event.shiftKey && !event.ctrlKey && !event.metaKey) onOpen(book);
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        onContextSelect?.(book, getSelectionModifiers(event));
      }}
      className={`flex h-20 min-w-0 cursor-pointer items-center gap-3 rounded-sm border p-2 transition-colors ${
        picked
          ? "border-primary bg-primary-muted"
          : isSelected
            ? "border-border-strong bg-surface-muted"
            : "border-border bg-surface hover:border-border-strong hover:bg-surface-muted"
      }`}
      draggable={Boolean(onDragStart) && (!selectionMode || picked)}
      onDragStartCapture={(event) => {
        event.dataTransfer.effectAllowed = "copyMove";
        event.dataTransfer.setData("application/x-lyceum-book", book.fileHash);
        setBookDragImage(event.dataTransfer, Math.max(1, selectedCount));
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
      <div ref={thumbnailRef} className="relative flex h-16 w-11 flex-shrink-0 items-center justify-center overflow-hidden rounded-sm border border-border bg-background">
        {thumbnail ? <CoverImage src={thumbnail} alt="" /> : <FileText size={16} className="text-foreground-subtle" />}
        {picked && (
          <span className="absolute inset-0 flex items-center justify-center bg-primary/70 text-primary-foreground">
            {selection === "partial" ? <Minus size={18} /> : <Check size={18} />}
          </span>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 text-xs leading-4 text-foreground" title={getTitleWithoutExtension(book.title, book.fileType)}>
          {getTitleWithoutExtension(book.title, book.fileType)}
        </p>
        <p className="mt-0.5 truncate text-[11px] text-foreground-subtle">{book.author || getBookFolderLabel(book.filePath)}</p>
        <div className="mt-1 flex min-w-0 items-center gap-1.5 text-[11px] text-foreground-muted">
          {icon && <icon.Icon size={12} className={`shrink-0 ${icon.color}`} aria-label={t(READING_STATUS_LABEL_KEYS[status])} />}
          <FormatChips book={book} selectedFilesKey={selectedFilesKey} onToggleFile={onToggleFile} className="min-w-0" room={14} />
        </div>
      </div>
    </div>
  );
}

export default memo(BookTile, (previous, next) => (
  areBooksEqual(previous.book, next.book) &&
  previous.isSelected === next.isSelected &&
  previous.selectionMode === next.selectionMode &&
  previous.selectedFilesKey === next.selectedFilesKey &&
  previous.onToggleFile === next.onToggleFile &&
  previous.selectedCount === next.selectedCount &&
  previous.onDragStart === next.onDragStart &&
  previous.canDropOnBook === next.canDropOnBook &&
  previous.onDropOnBook === next.onDropOnBook
));
