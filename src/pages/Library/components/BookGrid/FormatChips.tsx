import { FileText } from "lucide-react";
import MoreMenu from "../../../../components/ui/MoreMenu";
import { BookWithThumbnail } from "../../../../types/LibraryTypes";
import { getBookFolderLabel, getFileTypeLabel } from "../../utils";
import { useTranslation } from "../../../../i18n";
import { fittingLabels, getBookFiles } from "./bookFiles";
import { getSelectionModifiers, type SelectionModifiers } from "./selectionModifiers";

interface FormatChipsProps {
  book: BookWithThumbnail;
  selectedFilesKey: string;
  onSelectFile?: (book: BookWithThumbnail, file: BookWithThumbnail, modifiers: Partial<SelectionModifiers>) => void;
  className?: string;
  /** Letters that fit; the files that do not are in the "+N" menu. */
  room?: number;
}

const QUIET = "shrink-0 cursor-pointer rounded-sm px-1 py-0.5 transition-colors";

/**
 * The formats of a book, on one line. For a merged book each one selects only
 * that file, so a single format can be copied, moved, converted or deleted
 * without touching the others.
 */
export default function FormatChips({ book, selectedFilesKey, onSelectFile, className = "", room = 9 }: FormatChipsProps) {
  const { t } = useTranslation();
  const files = getBookFiles(book);
  const labelOf = (file: BookWithThumbnail) => getFileTypeLabel(file.fileType, file.filePath);

  if (files.length <= 1 || !onSelectFile) {
    const labels = [...new Set((files.length ? files : [book]).map(labelOf))];
    return <span className={`truncate uppercase text-foreground-subtle ${className}`} title={labels.length > 1 ? labels.join(" · ") : undefined}>{labels.join(" · ")}</span>;
  }

  const selected = new Set(selectedFilesKey ? selectedFilesKey.split(",") : []);
  // With the whole book selected the mark on it already says so.
  const marked = (file: BookWithThumbnail) => selected.size < files.length && selected.has(file.fileHash);
  const nameOf = (file: BookWithThumbnail) => file.fileName || file.filePath?.split(/[\\/]/).pop() || file.title;
  // Selected files come first, so they stay in sight when not all fit.
  const ordered = [...files].sort((a, b) => Number(selected.has(b.fileHash)) - Number(selected.has(a.fileHash)));
  const fits = fittingLabels(ordered.map(labelOf), room);
  const shown = fits === files.length ? files : ordered.slice(0, fits);

  return (
    <span
      className={`flex min-w-0 flex-nowrap items-center gap-1 overflow-hidden text-[11px] uppercase ${className}`}
      role="group"
      aria-label={t("library:formats.groupLabel", { count: files.length })}
    >
      {shown.map((file) => (
        <button
          key={file.fileHash}
          type="button"
          aria-pressed={selected.has(file.fileHash)}
          title={t("library:formats.chipTitle", { file: nameOf(file), folder: getBookFolderLabel(file.filePath) })}
          onClick={(event) => {
            event.stopPropagation();
            onSelectFile(book, file, getSelectionModifiers(event));
          }}
          onDoubleClick={(event) => event.stopPropagation()}
          className={`${QUIET} ${marked(file) ? "bg-primary text-primary-foreground" : "text-foreground-subtle hover:bg-border hover:text-foreground"}`}
        >
          {labelOf(file)}
        </button>
      ))}
      {fits < files.length && (
        <MoreMenu
          label={t("library:formats.groupLabel", { count: files.length })}
          buttonClassName={`${QUIET} tabular-nums text-foreground-subtle hover:bg-border hover:text-foreground`}
          actions={files.map((file) => ({
            id: file.fileHash,
            title: `${labelOf(file)} · ${nameOf(file)}`,
            icon: <FileText size={13} />,
            checked: selected.has(file.fileHash),
            onClick: () => onSelectFile(book, file, { ctrlKey: true }),
          }))}
        >
          +{files.length - fits}
        </MoreMenu>
      )}
    </span>
  );
}
