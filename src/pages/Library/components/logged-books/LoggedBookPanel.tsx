import { useEffect, useRef, useState } from "react";
import { GitMerge, Search, Trash2, Upload, X } from "lucide-react";
import { useTranslation } from "../../../../i18n";
import { getTitleWithoutExtension } from "../../utils";
import { defaultCoverSrc } from "../../../../features/library/cover/defaultCoverSrc";
import ReadingEntries from "./ReadingEntries";
import ReadingSummary from "./ReadingSummary";
import type { LoggedBookActions, LoggedEntry } from "./useLoggedBookActions";

const MAX_PAGES = 32_000;
const ACTION = "flex w-full cursor-pointer items-center justify-center gap-2 rounded-sm px-3 py-2.5 text-sm font-medium transition-colors";

/** Side panel of a logged book that is not in the library; the counterpart of the book details panel. */
export default function LoggedBookPanel({ entry, actions, onClose }: { entry: LoggedEntry; actions: LoggedBookActions; onClose: () => void }) {
  const { t } = useTranslation();
  const { book, match } = entry;
  const input = useRef<HTMLInputElement>(null);
  const totals = actions.totals.get(book.id) ?? { pages: 0, minutes: 0, sessions: 0, last: "" };
  const suggested = match && actions.suggestions.includes(entry) ? match : null;

  return (
    <div className={`flex h-full w-full min-w-0 flex-col ${actions.busyId === book.id ? "pointer-events-none opacity-60" : ""}`}>
      <div className="flex flex-shrink-0 items-center justify-between border-b border-border px-4 py-3">
        <h2 className="text-base font-semibold text-foreground">{t("library:detail.title")}</h2>
        <button type="button" onClick={onClose} title={t("common:actions.close")} aria-label={t("common:actions.close")} className="cursor-pointer rounded-sm p-1.5 transition-colors hover:bg-surface-muted">
          <X size={18} className="text-foreground-muted" />
        </button>
      </div>
      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        <div className="grid grid-cols-[minmax(118px,160px)_minmax(0,1fr)] gap-4">
          <button type="button" onClick={() => input.current?.click()} title={t("library:detail.editCover")} aria-label={t("library:detail.editCover")} className="group relative aspect-[3/4] cursor-pointer overflow-hidden rounded-md bg-surface-muted shadow-lg hover:ring-1 hover:ring-inset hover:ring-border-strong">
            <img src={book.thumbnail_url ?? defaultCoverSrc(book)} alt="" className="h-full w-full object-contain" />
            <span className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-backdrop text-xs font-medium text-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
              <Upload size={24} />
              {t("library:detail.editCover")}
            </span>
          </button>
          <input ref={input} type="file" accept="image/*" hidden onChange={(event) => { const image = event.target.files?.[0]; event.target.value = ""; if (image) void actions.setCover(entry, image); }} />
          <div className="min-w-0 space-y-3">
            <Field key={`title${book.id}`} label={t("library:detail.titleLabel")} value={book.title} required onSave={(title) => void actions.update(entry, { title })} />
            <Field key={`author${book.id}`} label={t("common:fields.author")} value={book.author ?? ""} onSave={(author) => void actions.update(entry, { author: author || null })} />
            <Field key={`isbn${book.id}`} label="ISBN" value={book.isbn ?? ""} onSave={(isbn) => void actions.update(entry, { isbn: isbn || null })} />
            <Field
              key={`pages${book.id}`}
              label={t("library:external.totalPages")}
              value={book.total_pages ? String(book.total_pages) : ""}
              numeric
              onSave={(total) => void actions.update(entry, { total_pages: total ? Math.min(MAX_PAGES, Math.max(1, Number(total))) : null })}
            />
          </div>
        </div>

        <ReadingSummary totals={totals} totalPages={book.total_pages ?? null} />
        <ReadingEntries key={book.id} logIds={[book.id]} />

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
          <button type="button" onClick={() => actions.askDelete(entry)} className={`${ACTION} text-destructive hover:bg-destructive-muted`}>
            <Trash2 size={16} className="shrink-0" />
            {t("library:external.deleteBook")}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Text that is written where it is read, and saved on Enter or when it is left. */
function Field({ label, value, numeric = false, required = false, onSave }: { label: string; value: string; numeric?: boolean; required?: boolean; onSave: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <label className="block">
      <span className="text-xs text-foreground-subtle">{label}</span>
      <input
        value={draft}
        inputMode={numeric ? "numeric" : undefined}
        placeholder="—"
        onChange={(event) => setDraft(numeric ? event.target.value.replace(/\D/g, "") : event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") {
            event.stopPropagation();
            setDraft(value);
          }
        }}
        onBlur={() => {
          const next = draft.trim();
          if (required && !next) setDraft(value);
          else if (next !== value) onSave(next);
        }}
        className={`mt-1 h-8 rounded-sm border border-border bg-input px-2 text-sm text-foreground outline-none placeholder:text-input-placeholder focus:border-primary ${numeric ? "w-24 tabular-nums" : "w-full"}`}
      />
    </label>
  );
}
