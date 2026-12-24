import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, FolderOpen, Highlighter, NotebookPen, Star } from "lucide-react";
import toast from "react-hot-toast";
import { getBookReadings } from "../../../../api/database";
import { useTabContext } from "../../../../contexts/TabContext";
import { isHighlightOnly, noteDisplayTitle, type Note, type NoteColor } from "../../../../core/notes";
import { NOTE_SWATCHES } from "../../../../features/notes/noteColors";
import { useLoggedBooks } from "../../../../features/reading-log/useLoggedBooks";
import { formatDate, formatDuration, formatNumber, useTranslation } from "../../../../i18n";
import type { DocumentRecord } from "../../../../types/LibraryTypes";
import { ToolbarButton } from "../browser/ToolbarButton";
import { ReaderSidePanel } from "./ReaderSidePanel";

const RECENT_DAYS = 14;
const MAX_MARKS = 60;
const DAY_MS = 86_400_000;

type TextField = "title" | "author" | "series" | "seriesIndex" | "publisher" | "publishDate" | "language" | "isbn";

interface BookSheetProps {
  fileHash: string;
  fileName?: string;
  filePath?: string;
  /** Where the reader is, in pages of the printed book. */
  page: number;
  totalPages: number;
  chapter: string | null;
  notes: Note[];
  pageOfNote: (note: Note) => number | null;
  onOpenNote: (note: Note, page: number) => void;
  onClose: () => void;
}

/** Text that becomes a field when it is clicked. Enter or leaving it saves. */
function Editable({ label, value, onSave, disabled, className = "" }: {
  label: string;
  value: string;
  onSave: (value: string) => void;
  disabled?: boolean;
  className?: string;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <input
      value={text}
      title={label}
      aria-label={label}
      placeholder={label}
      disabled={disabled}
      spellCheck={false}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => {
        if (text.trim() !== value) onSave(text.trim());
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key !== "Escape" || text === value) return;
        event.preventDefault();
        setText(value);
      }}
      className={`-mx-1.5 w-full min-w-0 rounded border border-transparent bg-transparent px-1.5 py-0.5 placeholder:text-foreground-subtle/60 hover:border-border focus:border-border-strong focus:bg-background focus:outline-none disabled:hover:border-transparent ${className}`}
    />
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-7 items-center gap-2 text-[13px]">
      <span className="w-[88px] flex-shrink-0 truncate text-foreground-subtle">{label}</span>
      <span className="flex min-w-0 flex-1 items-center gap-1.5 pl-1.5 text-foreground">{children}</span>
    </div>
  );
}

function Fold({ title, open = false, children }: { title: string; open?: boolean; children: ReactNode }) {
  return (
    <details open={open} className="group border-t border-border px-4 py-1">
      <summary className="flex h-9 cursor-pointer list-none items-center text-[11px] font-medium uppercase tracking-wide text-foreground-subtle hover:text-foreground">
        <span className="flex-1">{title}</span>
        <ChevronDown size={14} className="transition-transform group-open:rotate-180" />
      </summary>
      <div className="space-y-0.5 pb-3">{children}</div>
    </details>
  );
}

function formatBytes(bytes: number, locale: string): string {
  const megabytes = bytes / 1_048_576;
  return megabytes >= 1
    ? `${formatNumber(megabytes, locale, { maximumFractionDigits: 1 })} MB`
    : `${formatNumber(Math.max(1, Math.round(bytes / 1024)), locale)} KB`;
}

const localDay = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

/** Pages read in this book lately, and how long the rest should take. */
function OwnReading({ bookId, page, totalPages }: { bookId: string; page: number; totalPages: number }) {
  const { t, i18n } = useTranslation();
  const { totals } = useLoggedBooks();
  const own = totals.get(bookId);
  const readings = useQuery({ queryKey: ["readings", "book", bookId], queryFn: () => getBookReadings(bookId), enabled: Boolean(own) });
  const days = useMemo(() => {
    const now = Date.now();
    return Array.from({ length: RECENT_DAYS }, (_, index) => {
      const date = new Date(now - (RECENT_DAYS - 1 - index) * DAY_MS);
      const day = localDay(date);
      const pages = (readings.data ?? []).filter((reading) => String(reading.reading_date).slice(0, 10) === day).reduce((sum, reading) => sum + Number(reading.pages), 0);
      return { date, pages };
    });
  }, [readings.data]);
  if (!own) return null;
  const left = Math.max(0, totalPages - page);
  const minutesLeft = own.pages > 0 && own.minutes > 0 ? (own.minutes / own.pages) * left : 0;
  const most = Math.max(...days.map((day) => day.pages));
  return (
    <div className="mt-3 space-y-2.5">
      <div className="grid grid-cols-3 gap-2 text-center">
        {([
          [formatNumber(own.pages, i18n.language), t("common:fields.pages")],
          [formatDuration(own.minutes, i18n.language), t("pdf:sheet.time")],
          [minutesLeft > 0 ? `~${formatDuration(minutesLeft, i18n.language)}` : "–", t("pdf:sheet.left")],
        ] as const).map(([value, label]) => (
          <div key={label}>
            <div className="truncate text-sm font-semibold tabular-nums text-foreground">{value}</div>
            <div className="truncate text-[11px] text-foreground-subtle">{label}</div>
          </div>
        ))}
      </div>
      {most > 0 && (
        <div className="flex h-9 items-end gap-1" role="img" aria-label={t("pdf:sheet.recent")}>
          {days.map(({ date, pages }) => (
            <span
              key={date.getTime()}
              title={`${formatDate(date, i18n.language)} · ${t("common:units.page", { count: pages })}`}
              className={`flex-1 rounded-sm ${pages > 0 ? "bg-primary" : "bg-surface-muted"}`}
              style={{ height: pages > 0 ? `${Math.max(12, (pages / most) * 100)}%` : 3 }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function Marks({ notes, pageOfNote, onOpenNote }: Pick<BookSheetProps, "notes" | "pageOfNote" | "onOpenNote">) {
  const { t } = useTranslation();
  const [only, setOnly] = useState<NoteColor | "written" | null>(null);
  const marks = useMemo(
    () => notes.map((note) => ({ note, page: pageOfNote(note), written: !isHighlightOnly(note) })).sort((a, b) => (a.page ?? Infinity) - (b.page ?? Infinity)),
    [notes, pageOfNote],
  );
  if (marks.length === 0) return null;
  const colors = [...new Set(marks.map(({ note }) => note.color))];
  const written = marks.filter((mark) => mark.written).length;
  const shown = marks.filter((mark) => only === null || (only === "written" ? mark.written : mark.note.color === only));
  const chip = (id: NoteColor | "written", label: string, count: number, icon: ReactNode) => (
    <button
      key={id}
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={only === id}
      onClick={() => setOnly(only === id ? null : id)}
      className={`flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs tabular-nums ${only === id ? "border-primary bg-primary-muted text-primary" : "border-border text-foreground-muted hover:text-foreground"}`}
    >
      {icon}
      {count}
    </button>
  );
  return (
    <Fold title={t("pdf:sheet.marks")} open>
      <div className="flex flex-wrap gap-1.5 pb-2">
        {colors.map((color) => chip(color, t(`notes:color.${color}`), marks.filter(({ note }) => note.color === color).length, (
          <span className="h-2.5 w-2.5 rounded-full" style={{ background: NOTE_SWATCHES[color] }} />
        )))}
        {written > 0 && chip("written", t("notes:notebook.kindWritten"), written, <NotebookPen size={12} />)}
      </div>
      <ul className="-mx-2">
        {shown.slice(0, MAX_MARKS).map(({ note, page, written: hasText }) => (
          <li key={note.id}>
            <button
              type="button"
              disabled={page === null}
              onClick={() => page !== null && onOpenNote(note, page)}
              className="flex w-full items-start gap-2 rounded px-2 py-1.5 text-left hover:bg-surface-muted disabled:opacity-60"
            >
              <span className="mt-0.5" style={{ color: NOTE_SWATCHES[note.color] }}>{hasText ? <NotebookPen size={13} /> : <Highlighter size={13} />}</span>
              <span className="line-clamp-2 min-w-0 flex-1 text-[13px] leading-snug text-foreground">{noteDisplayTitle(note, 140)}</span>
              {page !== null && <span className="text-xs tabular-nums text-foreground-subtle">{page}</span>}
            </button>
          </li>
        ))}
      </ul>
    </Fold>
  );
}

/** The book itself: what it is, how far it was read, what was marked, and its file. */
export default function BookSheet({ fileHash, fileName, filePath, page, totalPages, chapter, notes, pageOfNote, onOpenNote, onClose }: BookSheetProps) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const { updateBookFile } = useTabContext();
  const key = useMemo(() => ["books", "sheet", fileHash], [fileHash]);
  const { data: book } = useQuery({
    queryKey: key,
    queryFn: async () => ((await window.api.getDocuments()) as DocumentRecord[]).find((item) => item.fileHash === fileHash) ?? null,
  });
  const { data: cover } = useQuery({
    queryKey: ["books", "sheet-cover", book?.thumbnailPath],
    queryFn: () => window.api.getThumbnail(book!.thumbnailPath!) as Promise<string | null>,
    enabled: Boolean(book?.thumbnailPath),
  });
  const { data: formats } = useQuery({
    queryKey: ["books", "sheet-formats", book?.bookId],
    queryFn: async () => ((await window.api.getDocumentsByBookId(book!.bookId!)) as DocumentRecord[]).filter((item) => item.fileHash !== fileHash),
    enabled: Boolean(book?.bookId),
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["books"] });
  const save = async (field: TextField, value: string) => {
    if (field === "title" && !value) return;
    const result = await window.api.updateMetadata(fileHash, { [field]: value }, true);
    if (!result?.success) toast.error(t("library:detail.toasts.updateFailed"));
    else if (field === "title") updateBookFile(fileHash, { fileName: value });
    await refresh();
  };
  const rename = async (name: string) => {
    const result = await window.api.renameBookFile(fileHash, name);
    if (result.success === false) toast.error(t("library:detail.toasts.updateError", { message: result.error }));
    else updateBookFile(fileHash, { filePath: result.filePath });
    await refresh();
  };
  const rate = async (rating: number) => {
    await window.api.updateRating(fileHash, rating === book?.rating ? 0 : rating);
    await refresh();
  };

  const path = book?.filePath ?? filePath ?? "";
  const file = path.split(/[/\\]/).pop() ?? "";
  const extension = /\.[a-z0-9]{1,5}$/i.exec(file)?.[0] ?? "";
  const done = totalPages > 0 ? Math.min(100, Math.round((page / totalPages) * 100)) : 0;
  const text = (field: TextField, label: string, className?: string) => (
    <Editable label={label} value={String(book?.[field] ?? "")} disabled={!book} onSave={(value) => void save(field, value)} className={className} />
  );

  return (
    <ReaderSidePanel title={t("pdf:sheet.title")} onClose={onClose}>
      <div className="flex gap-3.5 px-4 pb-4 pt-4">
        <div className="h-[126px] w-[88px] flex-shrink-0 overflow-hidden rounded border border-border bg-surface-muted">
          {cover && <img src={cover} alt="" className="h-full w-full object-cover" />}
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          {book ? text("title", t("common:fields.title"), "text-[15px] font-semibold text-foreground") : <span className="truncate text-[15px] font-semibold text-foreground">{fileName}</span>}
          {text("author", t("common:fields.author"), "text-[13px] text-foreground-muted")}
          {book && (
            <div role="radiogroup" aria-label={t("library:detail.score")} className="mt-auto flex">
              {[1, 2, 3, 4, 5].map((value) => (
                <button key={value} type="button" role="radio" aria-checked={book.rating === value} aria-label={String(value)} onClick={() => void rate(value)} className={`p-0.5 ${value <= book.rating ? "text-primary" : "text-foreground-subtle hover:text-foreground"}`}>
                  <Star size={15} fill={value <= book.rating ? "currentColor" : "none"} />
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="border-t border-border px-4 py-3.5">
        <div className="flex items-baseline gap-2 text-[13px]">
          <span className="min-w-0 flex-1 truncate text-foreground">{chapter}</span>
          <span className="tabular-nums text-foreground-muted">{t("pdf:sheet.pageOf", { page, total: totalPages })}</span>
        </div>
        <div role="progressbar" aria-valuenow={done} aria-valuemin={0} aria-valuemax={100} className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-muted">
          <div className="h-full rounded-full bg-primary" style={{ width: `${done}%` }} />
        </div>
        {book?.bookId && <OwnReading bookId={book.bookId} page={page} totalPages={totalPages} />}
      </div>

      <Marks notes={notes} pageOfNote={pageOfNote} onOpenNote={onOpenNote} />

      {book && (
        <>
          <Fold title={t("pdf:sheet.details")}>
            <Row label={t("pdf:sheet.series")}>{text("series", t("pdf:sheet.series"), "flex-1")}{text("seriesIndex", t("pdf:sheet.volume"), "ml-1 !w-11 flex-shrink-0 border-border text-center")}</Row>
            <Row label={t("pdf:sheet.publisher")}>{text("publisher", t("pdf:sheet.publisher"), "flex-1")}</Row>
            <Row label={t("common:fields.date")}>{text("publishDate", t("common:fields.date"), "flex-1")}</Row>
            <Row label={t("pdf:sheet.language")}>{text("language", t("pdf:sheet.language"), "flex-1")}</Row>
            <Row label="ISBN">{text("isbn", "ISBN", "flex-1")}</Row>
          </Fold>
          <Fold title={t("library:detail.file")}>
            <Row label={t("common:fields.name")}>
              <Editable label={t("pdf:sheet.fileName")} value={extension ? file.slice(0, -extension.length) : file} onSave={(name) => name && void rename(name)} className="flex-1" />
              <span className="text-foreground-subtle">{extension}</span>
            </Row>
            <Row label={t("pdf:sheet.size")}>{formatBytes(book.fileSize, i18n.language)}</Row>
            <Row label={t("library:detail.folder")}>
              <span className="min-w-0 flex-1 truncate" title={path}>{path.split(/[/\\]/).at(-2)}</span>
              <ToolbarButton label={t("library:detail.openFolder")} onClick={() => void window.api.showBookInFolder(path)}><FolderOpen size={14} /></ToolbarButton>
            </Row>
            {formats && formats.length > 0 && (
              <Row label={t("library:detail.formats")}>{formats.map((item) => item.filePath.split(".").pop()?.toUpperCase()).join(" · ")}</Row>
            )}
            <Row label={t("library:detail.addedOn")}>{formatDate(new Date(book.createdAt), i18n.language)}</Row>
          </Fold>
        </>
      )}
    </ReaderSidePanel>
  );
}
