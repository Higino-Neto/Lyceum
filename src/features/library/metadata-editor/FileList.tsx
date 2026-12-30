import { FileText, Library } from "lucide-react";
import { useTranslation } from "../../../i18n";
import { formatBytes, formatLabels } from "../model/fileLabels";
import { useEditorContext } from "./useEditor";

/** The book, whose values its files follow, and each file, which may have some of its own. */
export default function FileList() {
  const { t, i18n } = useTranslation();
  const editor = useEditorContext();
  const files = editor.books.filter(editor.isFile);
  const labels = formatLabels(files);
  return (
    <aside className="min-h-0 space-y-0.5 overflow-y-auto border-r border-border p-2">
      {editor.books.map((book) => {
        const chosen = editor.one === book;
        const isFile = editor.isFile(book);
        const own = editor.ownCount(book);
        const changes = editor.changesOf(book);
        const Icon = isFile ? FileText : Library;
        const facts = [
          book.fileSize > 0 && formatBytes(book.fileSize, i18n.language),
          book.numPages > 1 && t("library:units.pagesAbbrev", { count: book.numPages }),
        ].filter(Boolean).join(" · ");
        return (
          <button
            key={book.fileHash}
            type="button"
            aria-pressed={chosen}
            title={isFile ? book.fileName ?? undefined : undefined}
            onClick={() => editor.select(book.fileHash)}
            className={`flex min-h-[52px] w-full cursor-pointer items-center gap-3 rounded-sm px-3 py-2 text-left ${isFile ? "" : "mb-2"} ${chosen ? "bg-primary-muted" : "hover:bg-surface-muted"}`}
          >
            <Icon size={16} className="shrink-0 text-foreground-muted" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium text-foreground">{isFile ? labels[files.indexOf(book)] : t("library:metadata.general")}</span>
              <span className="block truncate text-xs text-foreground-subtle">{isFile ? facts : t("library:duplicates.groupCount", { count: files.length })}</span>
              {own > 0 && <span className="block truncate text-xs text-foreground-muted">{t("library:metadata.ownFields", { count: own })}</span>}
            </span>
            {changes > 0 && <span title={t("library:metadata.changes", { count: changes })} className="rounded-sm bg-surface-muted px-1.5 text-xs tabular-nums text-primary">{changes}</span>}
          </button>
        );
      })}
    </aside>
  );
}
