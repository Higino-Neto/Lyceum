import { useTranslation } from "../../../i18n";
import type { BookWithThumbnail } from "../../../types/LibraryTypes";
import { getBookFolderLabel, getTitleWithoutExtension } from "../utils";
import { useLazyThumbnail } from "./BookGrid/useLazyThumbnail";

function RecentBookCard({ book, onClick }: { book: BookWithThumbnail; onClick: () => void }) {
  const thumbnail = useLazyThumbnail(book);

  return (
    <button
      type="button"
      onClick={onClick}
      className="lyceum-library-recent-book lyceum-interactive-row flex min-w-[210px] max-w-[260px] cursor-pointer items-center gap-2 rounded-sm border border-border bg-surface/60 px-2 py-1.5 text-left transition-colors hover:border-border-strong hover:bg-surface"
    >
      <div className="flex h-9 w-7 flex-shrink-0 items-center justify-center overflow-hidden rounded-sm border border-border bg-background">
        <img src={thumbnail} alt="" className="h-full w-full object-contain" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs font-medium text-foreground">
          {getTitleWithoutExtension(book.title, book.fileType)}
        </p>
        <p className="mt-0.5 truncate text-[11px] text-foreground-subtle">
          {getBookFolderLabel(book.filePath)}
        </p>
      </div>
    </button>
  );
}

interface RecentBooksSectionProps {
  books: BookWithThumbnail[];
  onOpen: (book: BookWithThumbnail) => void;
}

/** "Continue reading": the last books opened anywhere in the library. */
export default function RecentBooksSection({ books, onOpen }: RecentBooksSectionProps) {
  const { t } = useTranslation();
  if (books.length === 0) return null;
  return (
    <section className="mb-4">
      <h2 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-foreground-subtle">
        {t("library:page.continueReading")}
      </h2>
      <div className="flex gap-2 overflow-x-auto pb-1">
        {books.map((book) => (
          <RecentBookCard key={book.fileHash} book={book} onClick={() => onOpen(book)} />
        ))}
      </div>
    </section>
  );
}
