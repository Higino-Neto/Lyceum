/** Finds books of the library to convert. */
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FilePlus, HardDrive, LibraryBig, Play, SlidersHorizontal } from "lucide-react";
import { FileConvert } from "../../../components/icons/appIcons";
import { BookWithThumbnail } from "../../../types/LibraryTypes";
import { fetchAllLibraryBooks } from "../../../components/library/fetchAllLibraryBooks";
import { useTranslation } from "../../../i18n/useTranslation";
import WelcomePanel, { WelcomeAction, WelcomeFormats } from "../../../components/ui/WelcomePanel";
import { LibraryPickerDialog } from "../../Library/components/picker/LibraryPickerDialog";
import { createLocalBook } from "../../../utils/localBooks";

interface LibrarySearchPanelProps {
  selectedBooks: BookWithThumbnail[];
  onAddBooks: (books: BookWithThumbnail[]) => void;
  /** Nothing chosen or converting yet: explain the page instead of showing empty boxes. */
  welcome?: boolean;
}

export function LibrarySearchPanel({
  selectedBooks,
  onAddBooks,
  welcome = false,
}: LibrarySearchPanelProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const apiAvailable = Boolean(window.api?.listBooks);
  const canPickFiles = Boolean(window.api?.pickToolFiles);

  const addFromComputer = async () => {
    const picked = await window.api.pickToolFiles("books");
    const known = new Set(selectedBooks.map((book) => book.filePath));
    const books = picked.filter((file) => !known.has(file.path)).map((file, index) => createLocalBook(file, index));
    if (books.length > 0) onAddBooks(books);
  };
  const selectedHashes = useMemo(
    () => new Set(selectedBooks.map((book) => book.fileHash)),
    [selectedBooks],
  );

  const booksQuery = useQuery({
    queryKey: ["conversion-library-books"],
    queryFn: fetchAllLibraryBooks,
    enabled: apiAvailable,
    staleTime: 20_000,
  });

  const availableBooks = useMemo(
    () => (booksQuery.data ?? []).filter((book) => !selectedHashes.has(book.fileHash)),
    [booksQuery.data, selectedHashes],
  );

  const picker = (
    <LibraryPickerDialog
      open={open}
      books={availableBooks}
      onClose={() => setOpen(false)}
      multiple
      onSelectMany={(books) => {
        onAddBooks(books);
        setOpen(false);
      }}
    />
  );

  if (welcome) {
    const steps = [
      { icon: <LibraryBig size={16} />, title: t("conversion:welcome.step1Title"), body: t("conversion:welcome.step1Body") },
      { icon: <SlidersHorizontal size={16} />, title: t("conversion:welcome.step2Title"), body: t("conversion:welcome.step2Body") },
      { icon: <Play size={16} />, title: t("conversion:welcome.step3Title"), body: t("conversion:welcome.step3Body") },
    ];
    return (
      <>
        <WelcomePanel
          className="mb-3"
          icon={<FileConvert size={28} strokeWidth={1.75} />}
          title={t("conversion:welcome.title")}
          actions={apiAvailable ? (
            <>
              <WelcomeAction primary icon={<LibraryBig size={16} />} onClick={() => setOpen(true)}>{t("conversion:welcome.fromLibrary")}</WelcomeAction>
              {canPickFiles && (
                <WelcomeAction icon={<HardDrive size={16} />} onClick={() => void addFromComputer()}>{t("conversion:libraryPanel.addFromComputer")}</WelcomeAction>
              )}
            </>
          ) : <p className="text-sm text-foreground-subtle">{t("conversion:libraryPanel.desktopOnly")}</p>}
          steps={steps}
          footer={<WelcomeFormats label={t("conversion:welcome.formats")} formats={["EPUB", "PDF", "MOBI", "AZW3", "DOCX", "CBZ", "FB2", "TXT"]} />}
        />
        {picker}
      </>
    );
  }

  return (
    <>
      <section className="mb-3 rounded-sm border border-border bg-surface/40">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-foreground">
              {t("conversion:libraryPanel.title")}
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canPickFiles && (
              <button
                type="button"
                onClick={() => void addFromComputer()}
                className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-sm border border-border-strong bg-background px-3 text-xs font-medium text-foreground hover:bg-surface-muted hover:text-foreground"
              >
                <HardDrive size={14} />
                <span>{t("conversion:libraryPanel.addFromComputer")}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setOpen(true)}
              className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-sm border border-border-strong bg-background px-3 text-xs font-medium text-foreground hover:bg-surface-muted hover:text-foreground"
            >
              <FilePlus size={14} />
              <span>{t("conversion:libraryPanel.open")}</span>
            </button>
          </div>
        </div>
        {!apiAvailable ? (
          <div className="rounded-sm border border-dashed border-border px-4 py-8 text-center text-sm text-foreground-subtle">
            {t("conversion:libraryPanel.desktopOnly")}
          </div>
        ) : null}
      </section>
      {picker}
    </>
  );
}
