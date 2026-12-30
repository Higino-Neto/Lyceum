import { memo } from "react";
import { useTranslation } from "../../../../i18n";
import { READING_STATUS_LABEL_KEYS } from "../../../../lib/readingStatus";
import { getBookFolderLabel, getTitleWithoutExtension } from "../../utils";
import { getDisplayReadingStatus, getReadingStatusIcon } from "./bookStatus";
import CoverImage from "../../../../components/CoverImage";
import FormatChips from "./FormatChips";
import OwnedMark from "./OwnedMark";
import SelectionCheck from "./SelectionCheck";
import { areItemsEqual, useBookItem, type BookItemProps } from "./useBookItem";
import { useLazyThumbnail } from "./useLazyThumbnail";

/** A small cover with the text beside it: more books on screen than the grid. */
function BookTile(item: BookItemProps) {
  const { book, framed, owned, selectedFilesKey = "", onSelectFile } = item;
  const { t } = useTranslation();
  const cover = useLazyThumbnail(book);
  const { picked, partial, dimmed, toggle, handlers } = useBookItem(item);
  const status = getDisplayReadingStatus(book);
  const icon = getReadingStatusIcon(status);

  return (
    <div
      {...handlers}
      className={`group relative flex h-20 min-w-0 cursor-pointer items-center gap-3 rounded-sm border p-2 transition-colors duration-100 ${dimmed} ${
        picked ? "bg-primary-muted" : "bg-surface hover:bg-surface-muted"
      } ${framed ? "border-primary" : picked ? "border-primary-border" : "border-border hover:border-border-strong"}`}
    >
      <div className="relative h-16 w-11 flex-shrink-0 overflow-hidden rounded-sm border border-border bg-background">
        <CoverImage src={cover} alt="" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 pr-6 text-xs leading-4 text-foreground" title={getTitleWithoutExtension(book.title, book.fileType)}>
          {getTitleWithoutExtension(book.title, book.fileType)}
        </p>
        <p className="mt-0.5 truncate text-[11px] text-foreground-subtle">{book.author || getBookFolderLabel(book.filePath)}</p>
        <div className="mt-1 flex min-w-0 items-center gap-1.5 text-[11px] text-foreground-muted">
          {owned && <OwnedMark />}
          {icon && <icon.Icon size={12} className={`shrink-0 ${icon.color}`} aria-label={t(READING_STATUS_LABEL_KEYS[status])} />}
          <FormatChips book={book} selectedFilesKey={selectedFilesKey} onSelectFile={onSelectFile} className="min-w-0" room={14} />
        </div>
      </div>
      <SelectionCheck picked={picked} partial={partial} onToggle={toggle} className="absolute right-1.5 top-1.5" />
    </div>
  );
}

export default memo(BookTile, (previous, next) => areItemsEqual(previous, next));
