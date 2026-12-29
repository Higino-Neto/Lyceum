import { isDeviceBook } from "../../kindle/deviceSending";
import { useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, FolderOpen, Highlighter, Link2, NotebookPen, Undo2 } from "lucide-react";
import { getBookReadings } from "../../../api/database";
import { Tip } from "../../../components/ui/Tip";
import { fileNameFor } from "../../../core/library/naming";
import { isHighlightOnly, noteDisplayTitle, type Note, type NoteColor } from "../../../core/notes";
import { formatDate, formatDuration, formatNumber, useTranslation } from "../../../i18n";
import type { BookWithThumbnail } from "../../../types/LibraryTypes";
import { NOTE_SWATCHES } from "../../notes/noteColors";
import { useSourceNotes } from "../../notes/useNotes";
import { useLoggedBooks } from "../../reading-log/useLoggedBooks";
import { RareFields } from "./fields";
import { useEditorContext } from "./useEditor";

const RECENT_DAYS = 14;
const MAX_MARKS = 60;
const DAY_MS = 86_400_000;

/** What the reader knows when the book is open in it. */
export interface ReadingPlace {
  /** In pages of the printed book. */
  page: number;
  total: number;
  chapter: string | null;
  pageOfNote: (note: Note) => number | null;
  onOpenNote: (note: Note, page: number) => void;
}

function Fold({ title, count, open = false, children }: { title: string; count?: number; open?: boolean; children: ReactNode }) {
  return (
    <details
      open={open}
      // The last one opens below the edge: bring what it holds into view.
      onToggle={(event) => { if (event.currentTarget.open && !open) event.currentTarget.scrollIntoView({ block: "nearest", behavior: "smooth" }); }}
      className="group border-t border-border"
    >
      <summary className="flex h-10 cursor-pointer list-none items-center gap-1.5 text-xs font-medium text-foreground-muted hover:text-foreground">
        <ChevronRight size={13} className="transition-transform group-open:rotate-90" aria-hidden />
        {title}
        {count !== undefined && <span className="tabular-nums text-foreground-subtle">{count}</span>}
      </summary>
      <div className="pb-4">{children}</div>
    </details>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-foreground-subtle">{label}</div>
      <div className="truncate text-sm text-foreground">{children}</div>
    </div>
  );
}

const localDay = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

/** How far the book was read, the pages of the last days, and how long the rest should take. */
function Reading({ book, page, total, chapter }: { book: BookWithThumbnail; page: number; total: number; chapter: string | null }) {
  const { t, i18n } = useTranslation();
  const { totals } = useLoggedBooks();
  const own = book.bookId ? totals.get(book.bookId) : undefined;
  const readings = useQuery({ queryKey: ["readings", "book", book.bookId], queryFn: () => getBookReadings(book.bookId!), enabled: Boolean(own) });
  const days = useMemo(() => {
    const now = Date.now();
    return Array.from({ length: RECENT_DAYS }, (_, index) => {
      const date = new Date(now - (RECENT_DAYS - 1 - index) * DAY_MS);
      const day = localDay(date);
      const pages = (readings.data ?? []).filter((reading) => String(reading.reading_date).slice(0, 10) === day).reduce((sum, reading) => sum + Number(reading.pages), 0);
      return { date, pages };
    });
  }, [readings.data]);
  const done = Math.min(100, Math.round((page / total) * 100));
  const minutesLeft = own && own.pages > 0 && own.minutes > 0 ? (own.minutes / own.pages) * Math.max(0, total - page) : 0;
  const most = Math.max(...days.map((day) => day.pages));
  return (
    <div className="space-y-3">
      <div>
        <div className="flex items-baseline gap-2 text-sm">
          <span className="min-w-0 flex-1 truncate text-foreground">{chapter}</span>
          <span className="tabular-nums text-foreground-muted">{t("pdf:sheet.pageOf", { page, total })}</span>
        </div>
        <div role="progressbar" aria-label={t("library:metadata.reading")} aria-valuenow={done} aria-valuemin={0} aria-valuemax={100} className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-muted">
          <div className="h-full rounded-full bg-primary" style={{ width: `${done}%` }} />
        </div>
      </div>
      {own && (
        <div className="grid grid-cols-4 items-end gap-3">
          <Fact label={t("common:fields.pages")}>{formatNumber(own.pages, i18n.language)}</Fact>
          <Fact label={t("pdf:sheet.time")}>{formatDuration(own.minutes, i18n.language)}</Fact>
          {minutesLeft > 0 && <Fact label={t("pdf:sheet.left")}>~{formatDuration(minutesLeft, i18n.language)}</Fact>}
          {most > 0 && (
            <div className="flex h-9 items-end gap-0.5" role="img" aria-label={t("pdf:sheet.recent")}>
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
      )}
    </div>
  );
}

/** Highlights and notes of the book. In the reader, a click goes to the page. */
function Marks({ notes, pageOfNote, onOpenNote }: { notes: Note[]; pageOfNote: (note: Note) => number | null; onOpenNote?: ReadingPlace["onOpenNote"] }) {
  const { t } = useTranslation();
  const [only, setOnly] = useState<NoteColor | "written" | null>(null);
  const marks = useMemo(
    () => notes.map((note) => ({ note, page: pageOfNote(note), written: !isHighlightOnly(note) })).sort((a, b) => (a.page ?? Infinity) - (b.page ?? Infinity)),
    [notes, pageOfNote],
  );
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
      className={`flex h-7 cursor-pointer items-center gap-1.5 rounded-sm border px-2 text-xs tabular-nums ${only === id ? "border-primary bg-primary-muted text-primary" : "border-border text-foreground-muted hover:text-foreground"}`}
    >
      {icon}
      {count}
    </button>
  );
  return (
    <>
      <div className="flex flex-wrap gap-1.5 pb-2">
        {colors.map((color) => chip(color, t(`notes:color.${color}`), marks.filter(({ note }) => note.color === color).length, (
          <span className="h-2.5 w-2.5 rounded-full" style={{ background: NOTE_SWATCHES[color] }} />
        )))}
        {written > 0 && chip("written", t("notes:notebook.kindWritten"), written, <NotebookPen size={12} />)}
      </div>
      <ul className="-mx-2 max-h-72 overflow-y-auto">
        {shown.slice(0, MAX_MARKS).map(({ note, page, written: hasText }) => (
          <li key={note.id}>
            <button
              type="button"
              disabled={page === null || !onOpenNote}
              onClick={() => page !== null && onOpenNote?.(note, page)}
              className="flex w-full items-start gap-2 rounded-sm px-2 py-1.5 text-left enabled:cursor-pointer enabled:hover:bg-surface-muted"
            >
              <span className="mt-0.5" style={{ color: NOTE_SWATCHES[note.color] }}>{hasText ? <NotebookPen size={13} /> : <Highlighter size={13} />}</span>
              <span className="line-clamp-2 min-w-0 flex-1 text-sm leading-snug text-foreground">{noteDisplayTitle(note, 140)}</span>
              {page !== null && <span className="text-xs tabular-nums text-foreground-subtle">{page}</span>}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

function formatBytes(bytes: number, locale: string): string {
  const megabytes = bytes / 1_048_576;
  return megabytes >= 1
    ? `${formatNumber(megabytes, locale, { maximumFractionDigits: 1 })} MB`
    : `${formatNumber(Math.max(1, Math.round(bytes / 1024)), locale)} KB`;
}

const ROUND = "flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-sm border border-border bg-surface text-foreground-muted transition-colors hover:bg-surface-muted hover:text-foreground";

/** The file goes by the title; another name can be typed. */
function FileName({ book }: { book: BookWithThumbnail }) {
  const { t } = useTranslation();
  const editor = useEditorContext();
  const name = editor.nameOf(book);
  const extension = /\.[a-z0-9]{1,5}$/i.exec(book.filePath ?? "")?.[0] ?? "";
  const titled = fileNameFor(editor.forms[book.fileHash]!.title);
  return (
    <div className="mb-3">
      <label htmlFor="metadata-file-name" className="mb-1 block text-xs text-foreground-subtle">{t("pdf:sheet.fileName")}</label>
      <div className="flex gap-1.5">
        <div className={`flex h-9 min-w-0 flex-1 items-center rounded-sm border bg-input px-3 text-sm focus-within:border-primary ${editor.isRenamed(book) ? "border-primary/60" : "border-border"}`}>
          <input
            id="metadata-file-name"
            value={name}
            spellCheck={false}
            onChange={(event) => editor.setName(book, { typed: event.target.value })}
            className="min-w-0 flex-1 bg-transparent text-foreground outline-none"
          />
          <span className="text-foreground-subtle">{extension}</span>
        </div>
        {titled && name !== titled && (
          <Tip content={t("library:metadata.nameAsTitle")}>
            <button type="button" aria-label={t("library:metadata.nameAsTitle")} onClick={() => editor.setName(book, "title")} className={ROUND}><Link2 size={15} /></button>
          </Tip>
        )}
        {editor.isRenamed(book) && (
          <Tip content={t("library:metadata.keepName")}>
            <button type="button" aria-label={t("library:metadata.keepName")} onClick={() => editor.setName(book, { typed: editor.baseName(book) })} className={ROUND}><Undo2 size={15} /></button>
          </Tip>
        )}
      </div>
    </div>
  );
}

function FileFacts({ book }: { book: BookWithThumbnail }) {
  const { t, i18n } = useTranslation();
  const path = book.filePath ?? "";
  const day = (value: string | number | null | undefined) => {
    const date = value ? new Date(value) : null;
    return date && !Number.isNaN(date.getTime()) ? formatDate(date, i18n.language) : "–";
  };
  return (
    <>
      {!isDeviceBook(book.fileHash) && <FileName key={book.fileHash} book={book} />}
      <div className="grid grid-cols-4 gap-x-3 gap-y-3">
        <Fact label={t("library:metadata.format")}>{(path.split(".").pop() || book.fileType || "").toUpperCase()}</Fact>
        <Fact label={t("pdf:sheet.size")}>{book.fileSize ? formatBytes(book.fileSize, i18n.language) : "–"}</Fact>
        <Fact label={t("common:fields.pages")}>{book.numPages > 0 ? formatNumber(book.numPages, i18n.language) : "–"}</Fact>
        <Fact label={t("library:detail.folder")}>
          <button type="button" title={path} onClick={() => void window.api.showBookInFolder(path)} className="flex max-w-full cursor-pointer items-center gap-1.5 hover:text-primary">
            <FolderOpen size={13} className="shrink-0 text-foreground-subtle" aria-hidden />
            <span className="truncate">{path.split(/[/\\]/).at(-2)}</span>
          </button>
        </Fact>
        <Fact label={t("library:detail.addedOn")}>{day(book.createdAt)}</Fact>
        <Fact label={t("library:metadata.modified")}>{day(book.fileMtime ?? book.updatedAt)}</Fact>
        <Fact label={t("library:metadata.opened")}>{day(book.lastOpenedAt)}</Fact>
      </div>
    </>
  );
}

/** What is not metadata, but is of this book: where it was left, what was marked, and its file. */
export default function AboutBook({ book, place }: { book: BookWithThumbnail; place?: ReadingPlace }) {
  const { t } = useTranslation();
  const notes = useSourceNotes(book.fileHash);
  const pageOfNote = useMemo(() => place?.pageOfNote ?? ((note: Note) => note.anchors.find((anchor) => anchor.sourceKey === book.fileHash)?.page ?? null), [book.fileHash, place?.pageOfNote]);
  const page = place?.page ?? book.currentPage;
  const total = place?.total ?? book.numPages;
  return (
    <div className="mt-4">
      {total > 1 && (place || page > 1) && (
        <Fold title={t("library:metadata.reading")} open={Boolean(place)}><Reading book={book} page={page} total={total} chapter={place?.chapter ?? null} /></Fold>
      )}
      {notes.length > 0 && (
        <Fold title={t("pdf:sheet.marks")} count={notes.length} open={Boolean(place)}><Marks notes={notes} pageOfNote={pageOfNote} onOpenNote={place?.onOpenNote} /></Fold>
      )}
      {book.filePath && <Fold title={t("library:detail.file")} open><FileFacts book={book} /></Fold>}
      {!isDeviceBook(book.fileHash) && <Fold title={t("library:metadata.more")}><RareFields /></Fold>}
    </div>
  );
}
