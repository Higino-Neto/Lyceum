import { defaultCoverSrc } from "../cover/defaultCoverSrc";
import { Check, Library, LoaderCircle, X } from "lucide-react";
import { Tip } from "../../../components/ui/Tip";
import { useTranslation } from "../../../i18n";
import { missingFields } from "./model";
import { useEditorContext } from "./useEditor";

/** The books being edited: all together, or one of them. */
export default function BookList() {
  const { t } = useTranslation();
  const editor = useEditorContext();
  return (
    <aside className="min-h-0 overflow-y-auto border-r border-border p-2">
      <button
        type="button"
        aria-pressed={!editor.one}
        onClick={() => editor.select(null)}
        className={`mb-1 flex h-11 w-full cursor-pointer items-center gap-3 rounded-sm px-3 text-left ${editor.one ? "hover:bg-surface-muted" : "bg-primary-muted"}`}
      >
        <Library size={16} className="shrink-0 text-foreground-muted" aria-hidden />
        <span className="text-sm font-medium text-foreground">{t("library:metadata.all")}</span>
        <span className="ml-auto text-xs tabular-nums text-foreground-subtle">{editor.books.length}</span>
      </button>
      {editor.books.map((book) => {
        const form = editor.forms[book.fileHash]!;
        const cover = editor.covers[book.fileHash]?.preview ?? editor.thumbnails[book.fileHash];
        const missing = missingFields(form);
        const changes = editor.changesOf(book);
        const chosen = editor.one === book;
        return (
          <div key={book.fileHash} className={`group relative mb-0.5 rounded-sm ${chosen ? "bg-primary-muted" : "hover:bg-surface-muted"}`}>
            <button type="button" aria-pressed={chosen} onClick={() => editor.select(book.fileHash)} className="flex w-full cursor-pointer gap-3 p-2 text-left">
              <span className="flex h-[84px] w-14 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-surface-muted">
                <img src={cover ?? defaultCoverSrc({ title: form.title, author: form.author })} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-full w-full object-cover" />
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="line-clamp-2 break-words pr-3 text-sm font-medium leading-snug text-foreground">{form.title}</span>
                <span className="mt-0.5 truncate text-xs text-foreground-muted">{form.author || <span className="text-warning">{t("library:metadata.noAuthor")}</span>}</span>
                <span className="mt-auto flex items-center gap-2 whitespace-nowrap text-xs text-foreground-subtle">
                  <span className="hidden uppercase lg:inline">{book.fileType}</span>
                  {missing > 0 ? <span>{t("library:metadata.missing", { count: missing })}</span>
                    : <span className="flex items-center gap-1"><Check size={12} className="text-primary" aria-hidden />{t("library:metadata.complete")}</span>}
                  {editor.searching.has(book.fileHash) ? <LoaderCircle size={12} className="ml-auto animate-spin" aria-hidden />
                    : changes > 0 && <span title={t("library:metadata.changes", { count: changes })} className="ml-auto rounded-sm bg-surface-muted px-1.5 tabular-nums text-primary">{changes}</span>}
                </span>
              </span>
            </button>
            <Tip content={t("library:metadata.leaveOut")}>
              <button type="button" aria-label={t("library:metadata.leaveOut")} onClick={() => editor.leaveOut(book)} className="absolute right-1 top-1 cursor-pointer rounded-sm p-1 text-foreground-subtle opacity-0 hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100">
                <X size={12} />
              </button>
            </Tip>
          </div>
        );
      })}
    </aside>
  );
}
