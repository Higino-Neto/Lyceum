import { useEffect, useRef, useState } from "react";
import { BookMarked, GitMerge, Search, Upload, X } from "lucide-react";
import { useTranslation } from "../../../../i18n";
import { getTitleWithoutExtension } from "../../utils";
import ReadingSummary from "./ReadingSummary";
import type { LoggedBookActions, LoggedEntry } from "./useLoggedBookActions";

const MAX_PAGES = 32_000;
const ACTION = "flex w-full cursor-pointer items-center justify-center gap-2 rounded-sm px-3 py-2.5 text-sm font-medium transition-colors";

/** Side panel of a logged book that is not in the library; the counterpart of the book details panel. */
export default function LoggedBookPanel({ entry, actions, onClose }: { entry: LoggedEntry; actions: LoggedBookActions; onClose: () => void }) {
  const { t } = useTranslation();
  const { book, match } = entry;
  const input = useRef<HTMLInputElement>(null);
  const savedTotal = book.total_pages ? String(book.total_pages) : "";
  const [total, setTotal] = useState(savedTotal);
  useEffect(() => setTotal(savedTotal), [book.id, savedTotal]);
  const totals = actions.totals.get(book.id) ?? { pages: 0, minutes: 0, sessions: 0, last: "" };
  const suggested = match && actions.suggestions.includes(entry) ? match : null;

  const saveTotal = () => {
    if (total === savedTotal) return;
    void actions.setTotalPages(entry, total ? Math.min(MAX_PAGES, Math.max(1, Number(total))) : null);
  };

  return (
    <div className={`flex h-full w-full min-w-0 flex-col bg-surface ${actions.busyId === book.id ? "pointer-events-none opacity-60" : ""}`}>
      <div className="flex flex-shrink-0 items-center justify-between border-b border-border bg-surface/50 px-4 py-3">
        <h2 className="text-base font-semibold text-foreground">{t("library:detail.title")}</h2>
        <button type="button" onClick={onClose} title={t("common:actions.close")} aria-label={t("common:actions.close")} className="cursor-pointer rounded-sm p-1.5 transition-colors hover:bg-surface-muted">
          <X size={18} className="text-foreground-muted" />
        </button>
      </div>
      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        <div className="grid grid-cols-[minmax(118px,160px)_minmax(0,1fr)] gap-4">
          <button type="button" onClick={() => input.current?.click()} title={t("library:detail.editCover")} aria-label={t("library:detail.editCover")} className="group relative aspect-[3/4] cursor-pointer overflow-hidden rounded-md bg-surface-muted shadow-lg hover:ring-1 hover:ring-inset hover:ring-border-strong">
            {book.thumbnail_url
              ? <img src={book.thumbnail_url} alt="" className="h-full w-full object-contain" />
              : <span className="grid h-full place-items-center text-foreground-subtle"><BookMarked size={32} /></span>}
            <span className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-backdrop text-xs font-medium text-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
              <Upload size={24} />
              {t("library:detail.editCover")}
            </span>
          </button>
          <input ref={input} type="file" accept="image/*" hidden onChange={(event) => { const image = event.target.files?.[0]; event.target.value = ""; if (image) void actions.setCover(entry, image); }} />
          <div className="min-w-0 space-y-3">
            <div>
              <p className="text-xs text-foreground-subtle">{t("library:detail.titleLabel")}</p>
              <p className="break-words text-sm font-medium text-foreground">{book.title}</p>
            </div>
            {book.author && (
              <div>
                <p className="text-xs text-foreground-subtle">{t("common:fields.author")}</p>
                <p className="break-words text-sm text-foreground">{book.author}</p>
              </div>
            )}
            <label className="block">
              <span className="text-xs text-foreground-subtle">{t("library:external.totalPages")}</span>
              <input value={total} onChange={(event) => setTotal(event.target.value.replace(/\D/g, ""))} onBlur={saveTotal} onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()} inputMode="numeric" placeholder="—" className="mt-1 h-8 w-24 rounded-sm border border-border bg-input px-2 text-sm tabular-nums text-foreground outline-none placeholder:text-input-placeholder focus:border-primary" />
            </label>
          </div>
        </div>

        <ReadingSummary totals={totals} totalPages={book.total_pages ?? null} />

        <div className="space-y-2">
          {suggested && (
            <button type="button" onClick={() => actions.askMerge(entry, suggested)} className={`${ACTION} bg-primary text-primary-foreground hover:bg-primary-hover`}>
              <GitMerge size={16} className="shrink-0" />
              <span className="truncate">{t("library:external.mergeWith", { title: getTitleWithoutExtension(suggested.title, suggested.fileType) })}</span>
            </button>
          )}
          <button type="button" onClick={() => actions.pick(entry)} className={`${ACTION} ${suggested ? "bg-surface-muted text-foreground hover:bg-border-strong" : "bg-primary text-primary-foreground hover:bg-primary-hover"}`}>
            <Search size={16} className="shrink-0" />
            {t("library:external.pickHint")}
          </button>
        </div>
      </div>
    </div>
  );
}
