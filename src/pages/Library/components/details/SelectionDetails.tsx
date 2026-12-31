import { useMemo } from "react";
import { GitMerge, Pencil, Send, Shuffle, Trash2 } from "lucide-react";
import { isAccountBook } from "../../../../features/devices/account/model";
import { isEditableBook } from "../../../../features/kindle/deviceSending";
import CoverImage from "../../../../components/CoverImage";
import { Tip } from "../../../../components/ui/Tip";
import { isReaderSupported } from "../../../../features/library/model/readerFormats";
import { formatNumber, useTranslation } from "../../../../i18n";
import { getGroupRating, getGroupReadingStatus, READING_STATUS_LABEL_KEYS } from "../../../../lib/readingStatus";
import { bookKeyOf } from "../../../../core/library/library-books";
import type { BookWithThumbnail, ReadingStatus } from "../../../../types/LibraryTypes";
import { formatFileSize, getFileTypeLabel, getTitleWithoutExtension } from "../../utils";
import type { BookMenuActions } from "../BookContextMenu";
import { useLazyThumbnail } from "../BookGrid/useLazyThumbnail";
import Facts from "./Facts";
import RatingStars from "./RatingStars";
import StatusButtons from "./StatusButtons";
import DetailsPanel, { ACTION, PanelTitle, Shares } from "./panel";

interface SelectionDetailsProps {
  files: BookWithThumbnail[];
  actions: BookMenuActions;
  readOnly: boolean;
  busy: boolean;
  /** Selects only this book. */
  onPick: (book: BookWithThumbnail) => void;
  onClose: () => void;
}

const same = <T,>(values: T[]): T | undefined => (values.every((value) => value === values[0]) ? values[0] : undefined);
const tally = (values: string[]) => {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]);
};
/** Covers in the fan, and names in the list. */
const FAN = 5;
const LISTED = 50;

/** One entry for each book: the formats of a merged one are together. */
// eslint-disable-next-line react-refresh/only-export-components -- the books this panel counts
export function groupBooks(files: readonly BookWithThumbnail[]): BookWithThumbnail[] {
  const groups = new Map<string, BookWithThumbnail[]>();
  for (const file of files) {
    const key = bookKeyOf(file);
    groups.set(key, [...(groups.get(key) ?? []), file]);
  }
  return [...groups.values()].map((group) => (group.length > 1 ? { ...group[0]!, mergedBooks: group } : group[0]!));
}

function FanCover({ book, index, total }: { book: BookWithThumbnail; index: number; total: number }) {
  const cover = useLazyThumbnail(book);
  const middle = (total - 1) / 2;
  return (
    <span
      className="absolute left-1/2 top-3 h-36 w-24 overflow-hidden rounded-sm border border-border shadow-lg"
      style={{ transform: `translateX(calc(-50% + ${(index - middle) * 40}px)) rotate(${(index - middle) * 5}deg) translateY(${Math.abs(index - middle) * 5}px)`, zIndex: FAN - Math.abs(index - middle) }}
    >
      <CoverImage src={cover} alt="" />
    </span>
  );
}

/** What the selected books are together, and what can be done with all of them. */
export default function SelectionDetails({ files, actions, readOnly, busy, onPick, onClose }: SelectionDetailsProps) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage;
  const books = useMemo(() => groupBooks(files), [files]);
  const statuses = books.map(getGroupReadingStatus);
  const ratings = books.map(getGroupRating);
  const rated = ratings.filter((rating) => rating > 0);
  const pages = books.reduce((sum, book) => sum + Math.max(0, ...(book.mergedBooks ?? [book]).map((file) => file.numPages || 0)), 0);
  const formats = tally(files.map((file) => getFileTypeLabel(file.fileType, file.filePath)));
  const authors = new Set(books.map((book) => book.author?.trim().toLowerCase()).filter(Boolean)).size;
  const fan = books.slice(0, FAN);
  const buttons = [
    (!readOnly || files.every((file) => isEditableBook(file.fileHash))) && { id: "edit", label: `${t("library:metadata.title")} (F2)`, icon: <Pencil size={16} />, run: () => actions.editMetadata(files) },
    !files.some((file) => isAccountBook(file.fileHash)) && { id: "convert", label: t("library:menu.convert"), icon: <Shuffle size={16} />, run: () => actions.convert(files), disabled: !files.some((file) => isReaderSupported(file.filePath, file.fileType)) },
    !readOnly && { id: "kindle", label: t("library:details.sendToKindle"), icon: <Send size={16} />, run: () => actions.sendToKindle(files) },
    !readOnly && { id: "merge", label: t("library:page.merge"), icon: <GitMerge size={16} />, run: () => actions.merge(files) },
    !readOnly && { id: "remove", label: `${t("library:menu.remove")} (Del)`, icon: <Trash2 size={16} />, run: () => actions.remove(files) },
  ].filter((button) => typeof button === "object");

  return (
    <DetailsPanel heading={<PanelTitle>{t("library:menu.books", { count: books.length })}</PanelTitle>} onClose={onClose}>
      <div className="relative h-44 overflow-hidden" aria-hidden>
        {fan.map((book, index) => <FanCover key={book.fileHash} book={book} index={index} total={fan.length} />)}
      </div>
      {!readOnly && (
        <>
          <div className="flex justify-center"><RatingStars value={same(ratings) ?? 0} onChange={(value) => actions.setRating(files, value)} /></div>
          <StatusButtons value={same(statuses)} disabled={busy} onChange={(status: ReadingStatus) => actions.setStatus(files, status)} />
        </>
      )}
      <div className="flex justify-center gap-2">
        {buttons.map((button) => (
          <Tip key={button.id} content={button.label}>
            <button type="button" aria-label={button.label} disabled={busy || button.disabled} onClick={button.run} className={ACTION}>{button.icon}</button>
          </Tip>
        ))}
      </div>
      <Facts facts={[
        { label: t("library:details.totalSize"), value: formatFileSize(files.reduce((sum, file) => sum + (file.fileSize || 0), 0)) },
        files.length > books.length && { label: t("library:details.files"), value: formatNumber(files.length, locale) },
        pages > 0 && { label: t("library:list.columns.pages"), value: formatNumber(pages, locale) },
        authors > 0 && { label: t("library:catalog.facets.author"), value: formatNumber(authors, locale) },
        rated.length > 0 && { label: t("library:details.averageRating"), value: `${formatNumber(Math.round((rated.reduce((sum, rating) => sum + rating, 0) / rated.length) * 5) / 10, locale)} / 5` },
        { label: t("library:metadata.format"), value: formats.map(([format, count]) => (formats.length > 1 ? `${format} ${count}` : format)).join(" · "), wide: true },
      ]} />
      <Shares title={t("library:sections.readingStatus")} shares={tally(statuses).map(([status, count]) => ({ key: status, label: t(READING_STATUS_LABEL_KEYS[status as ReadingStatus]), count }))} />
      <ul className="border-t border-border pt-3">
        {books.slice(0, LISTED).map((book) => (
          <li key={book.fileHash}>
            <button type="button" onClick={() => onPick(book)} className="flex w-full min-w-0 cursor-pointer items-baseline gap-2 rounded-sm px-2 py-1.5 text-left text-xs hover:bg-surface-muted">
              <span className="min-w-0 flex-1 truncate text-foreground">{getTitleWithoutExtension(book.title, book.fileType)}</span>
              <span className="shrink-0 tabular-nums text-foreground-subtle">{formatFileSize((book.mergedBooks ?? [book]).reduce((sum, file) => sum + (file.fileSize || 0), 0))}</span>
            </button>
          </li>
        ))}
        {books.length > LISTED && <li className="px-2 py-1.5 text-xs text-foreground-subtle">+{formatNumber(books.length - LISTED, locale)}</li>}
      </ul>
    </DetailsPanel>
  );
}
