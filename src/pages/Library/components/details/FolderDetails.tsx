import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { FilePlus2, FolderOpen, FolderPlus, Library } from "lucide-react";
import CoverImage from "../../../../components/CoverImage";
import { Tip } from "../../../../components/ui/Tip";
import { formatDate, formatNumber, useTranslation } from "../../../../i18n";
import { READING_STATUS_LABEL_KEYS } from "../../../../lib/readingStatus";
import type { LibraryFileTypeFilter, ReadingStatus } from "../../../../types/LibraryTypes";
import { formatFileSize } from "../../utils";
import { useLazyThumbnail } from "../BookGrid/useLazyThumbnail";
import type { BookWithThumbnail } from "../../../../types/LibraryTypes";
import type { LibraryOverview } from "../../../../core/library/overview";
import Facts from "./Facts";
import RatingStars from "./RatingStars";
import DetailsPanel, { ACTION, PanelTitle, Shares } from "./panel";

/** Totals of a folder, or of the library when it is null. Kept until the library changes. */
// eslint-disable-next-line react-refresh/only-export-components -- the data this panel shows
export function useFolderOverview(folderPath: string | null, enabled = true) {
  return useQuery<LibraryOverview>({
    queryKey: ["library-overview", folderPath],
    queryFn: () => window.api.getLibraryOverview(folderPath, true),
    enabled: enabled && typeof window.api?.getLibraryOverview === "function",
    staleTime: Infinity,
    placeholderData: keepPreviousData,
  });
}

interface FolderDetailsProps {
  /** Null is the whole library. */
  folderPath: string | null;
  folderName: string;
  subfolders: number;
  onAddBooks: () => void;
  onNewFolder: () => void;
  onOpenFolder: () => void;
  /** Shows only the books of this status or format. */
  onFilter: (filter: { status?: ReadingStatus; format?: LibraryFileTypeFilter }) => void;
  onOpenBook: (fileHash: string) => void;
  onClose: () => void;
}

function LatestCover({ book, onOpen }: { book: LibraryOverview["latest"][number]; onOpen: () => void }) {
  const cover = useLazyThumbnail(book as unknown as BookWithThumbnail);
  return (
    <button type="button" onClick={onOpen} title={book.title} aria-label={book.title} className="aspect-[2/3] cursor-pointer overflow-hidden rounded-sm border border-border hover:border-border-strong">
      <CoverImage src={cover} alt="" />
    </button>
  );
}

/** Properties of the open folder, for when no book is selected. */
export default function FolderDetails({ folderPath, folderName, subfolders, onAddBooks, onNewFolder, onOpenFolder, onFilter, onOpenBook, onClose }: FolderDetailsProps) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage;
  const { data } = useFolderOverview(folderPath);
  const number = (value: number) => formatNumber(value, locale);
  const buttons = [
    { label: t("library:folders.addBook"), icon: <FilePlus2 size={16} />, run: onAddBooks },
    { label: t("library:folders.newFolder"), icon: <FolderPlus size={16} />, run: onNewFolder },
    { label: folderPath === null ? t("library:page.openLibraryFolder") : t("library:detail.openFolder"), icon: <FolderOpen size={16} />, run: onOpenFolder },
  ];
  const Icon = folderPath === null ? Library : FolderOpen;

  return (
    <DetailsPanel heading={<PanelTitle>{t("library:details.properties")}</PanelTitle>} onClose={onClose}>
      <div className="flex flex-col items-center gap-2 pt-2 text-center">
        <Icon size={40} strokeWidth={1.25} className="text-primary" aria-hidden />
        <h3 className="max-w-full break-words text-xl font-semibold leading-tight text-foreground">{folderName}</h3>
        {data && <p className="text-sm tabular-nums text-foreground-muted">{t("library:counts.book", { count: data.books })}{data.size > 0 && ` · ${formatFileSize(data.size)}`}</p>}
      </div>
      <div className="flex justify-center gap-2">
        {buttons.map((button) => (
          <Tip key={button.label} content={button.label}>
            <button type="button" aria-label={button.label} onClick={button.run} className={ACTION}>{button.icon}</button>
          </Tip>
        ))}
      </div>
      {data && data.latest.length > 0 && (
        <section>
          <h3 className="mb-2 text-xs text-foreground-subtle">{t("library:details.latest")}</h3>
          <div className="grid grid-cols-5 gap-2">
            {data.latest.map((book) => <LatestCover key={book.id} book={book} onOpen={() => onOpenBook(book.fileHash)} />)}
          </div>
        </section>
      )}
      {data && (
        <>
          <Facts facts={[
            { label: t("library:details.files"), value: number(data.files) },
            subfolders > 0 && { label: t("library:details.folders"), value: number(subfolders) },
            data.authors > 0 && { label: t("library:catalog.facets.author"), value: number(data.authors) },
            data.pages > 0 && { label: t("library:list.columns.pages"), value: number(data.pages) },
            data.pagesRead > 0 && { label: t("library:external.pagesRead"), value: number(data.pagesRead) },
            data.lastAdded && { label: t("library:details.lastAdded"), value: formatDate(new Date(data.lastAdded), locale) },
            data.rating !== null && { label: t("library:details.averageRating"), value: <RatingStars value={data.rating} size={13} /> },
            folderPath !== null && { label: t("library:detail.location"), value: folderPath, wide: true },
          ]} />
          <Shares title={t("library:sections.readingStatus")} shares={data.statuses.map(({ value, count }) => ({
            key: value, label: t(READING_STATUS_LABEL_KEYS[value as ReadingStatus]), count, onSelect: () => onFilter({ status: value as ReadingStatus }),
          }))} />
          <Shares title={t("library:metadata.format")} shares={data.formats.map(({ value, count, size }) => ({
            key: value, label: value.toUpperCase(), count, detail: formatFileSize(size), onSelect: () => onFilter({ format: value as LibraryFileTypeFilter }),
          }))} />
        </>
      )}
    </DetailsPanel>
  );
}
