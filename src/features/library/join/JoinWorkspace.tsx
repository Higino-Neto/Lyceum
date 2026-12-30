import { useMemo, useState, type ReactNode } from "react";
import { ChevronRight, Copy, Eye, EyeOff, FolderOpen, GitMerge, LoaderCircle, Trash2, X } from "lucide-react";
import toast from "react-hot-toast";
import ConfirmDialog from "../../../components/ConfirmDialog";
import { Tip } from "../../../components/ui/Tip";
import { useTranslation } from "../../../i18n";
import type { BookWithThumbnail, DocumentRecord } from "../../../types/LibraryTypes";
import { showUndoJoin } from "../catalog/undoToast";
import { defaultCoverSrc } from "../cover/defaultCoverSrc";
import CoverPanel from "../metadata-editor/CoverPanel";
import { MainFields, OtherFields } from "../metadata-editor/fields";
import { formOf } from "../metadata-editor/model";
import { EditorContext, useEditor } from "../metadata-editor/useEditor";
import { useKeepFocus } from "../metadata-editor/useKeepFocus";
import WebActions from "../metadata-editor/WebActions";
import type { DuplicateDoubt } from "../model/duplicates";
import { formatBytes, formatLabels } from "../model/fileLabels";
import { joinRequest, mainFileOf, openGroups, orderedBooks, startsOut, type JoinGroupView } from "./joinBooks";

const BUTTON = "flex h-9 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-sm border border-border bg-surface px-3 text-sm text-foreground transition-colors hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-40";
const PRIMARY = "flex h-9 shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-sm bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50";
const ROW_ACTION = "cursor-pointer rounded-sm p-2 text-foreground-subtle hover:text-foreground";
const CHECKBOX = "h-4 w-4 shrink-0 cursor-pointer accent-primary disabled:cursor-not-allowed disabled:opacity-40";
const DOUBT = { noAuthor: "library:duplicates.doubts.noAuthor", titles: "library:duplicates.doubts.titles", isbn: "library:duplicates.doubts.isbn" } as const satisfies Record<DuplicateDoubt, string>;

const formTitle = (file: DocumentRecord) => formOf(file as BookWithThumbnail).title;

interface JoinWorkspaceProps {
  titleId: string;
  title: string;
  groups: readonly JoinGroupView[];
  /** Groups the user said are not the same book. */
  dismissed?: readonly JoinGroupView[];
  /** What else goes on top of the list. */
  children?: ReactNode;
  /** Shown when no group is left. */
  empty: ReactNode;
  onLibraryChanged: () => void | Promise<void>;
  /** Looks for the groups again. */
  onReload: () => void | Promise<void>;
  onClose: () => void;
}

/** The groups on the left; the book the chosen one becomes, and its files, on the right. */
export default function JoinWorkspace({ titleId, title, groups, dismissed = [], children, empty, onLibraryChanged, onReload, onClose }: JoinWorkspaceProps) {
  const { t, i18n } = useTranslation();
  const editor = useEditor(useMemo(() => openGroups(groups), [groups]));
  const [byEntry] = useState(() => new Map(groups.map((group) => [mainFileOf(group).fileHash, { ...group, books: orderedBooks(group) }])));
  const [checked, setChecked] = useState<ReadonlySet<string>>(() => new Set([...byEntry].filter(([, group]) => group.sure).map(([hash]) => hash)));
  /** Books left out of their group. */
  const [out, setOut] = useState<ReadonlySet<string>>(() => new Set(groups.flatMap((group) => group.books.filter((book) => startsOut(group, book)).map((book) => book.key))));
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const [deleting, setDeleting] = useState<DocumentRecord | null>(null);
  const [showDismissed, setShowDismissed] = useState(false);
  /** The fields that are not needed to know which book this is. */
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);

  const { one, progress } = editor;
  const header = useKeepFocus<HTMLDivElement>([progress, busy, editor.books.length, one]);
  const booksOf = (entry: BookWithThumbnail) => byEntry.get(entry.fileHash)!.books
    .map((book) => ({ ...book, files: book.files.filter((file) => !gone.has(file.fileHash)) })).filter((book) => book.files.length > 0);
  const chosenOf = (entry: BookWithThumbnail) => booksOf(entry).filter((book) => !out.has(book.key));
  const canJoin = (entry: BookWithThumbnail) => chosenOf(entry).length > 1;
  const joining = editor.books.filter((entry) => checked.has(entry.fileHash) && canJoin(entry));
  const files = joining.flatMap(chosenOf).flatMap((book) => book.files).length;
  const sections = [
    { id: "sure", label: t("library:duplicates.sure"), entries: editor.books.filter((entry) => byEntry.get(entry.fileHash)!.sure) },
    { id: "check", label: t("library:duplicates.check"), entries: editor.books.filter((entry) => !byEntry.get(entry.fileHash)!.sure) },
  ].filter(({ entries }) => entries.length > 0);

  const shown = one ? booksOf(one).flatMap((book) => book.files.map((file) => ({ file, book }))) : [];
  const labels = formatLabels(shown.map(({ file }) => file));
  const rows = shown.map((row, index) => ({ ...row, label: labels[index]! }));

  const toggle = (set: ReadonlySet<string>, keys: string[], on: boolean) => {
    const next = new Set(set);
    for (const key of keys) if (on) next.add(key); else next.delete(key);
    return next;
  };
  const leave = (entry: BookWithThumbnail) => editor.leaveOut(entry);
  const attempt = async (task: () => Promise<void>) => {
    setBusy(true);
    try {
      await task();
    } catch (error) {
      console.error(error);
      toast.error(t("library:duplicates.failed"));
    } finally {
      setBusy(false);
    }
  };

  const join = () => attempt(async () => {
    const untitled = joining.find((entry) => !editor.forms[entry.fileHash]!.title.trim());
    if (untitled) {
      editor.select(untitled.fileHash);
      toast.error(t("library:metadata.emptyTitle"));
      return;
    }
    const result = await window.api.joinBooks(joining.map((entry) => joinRequest(
      chosenOf(entry).flatMap((book) => book.files), entry, editor.forms[entry.fileHash]!, editor.subjects, editor.covers[entry.fileHash],
    )));
    const failed = new Set(result.failed.map(({ index }) => index));
    const done = joining.filter((_, index) => !failed.has(index));
    if (result.undoId) {
      showUndoJoin(t("library:duplicates.joined", { count: done.length }), result.undoId, async () => { await onLibraryChanged(); await onReload(); });
    }
    if (failed.size > 0) toast.error(t("library:duplicates.notJoined", { count: failed.size }));
    if (result.coversFailed) toast.error(t("library:metadata.coverFailed"));
    await onLibraryChanged();
    if (done.length === editor.books.length) onClose();
    else done.forEach(leave);
  });
  const setDistinct = (group: JoinGroupView, distinct: boolean) => window.api.setDistinctFiles([group.books.flatMap((book) => book.files.map((file) => file.fileHash))], distinct);
  const dismiss = (entry: BookWithThumbnail) => attempt(async () => {
    await setDistinct(byEntry.get(entry.fileHash)!, true);
    leave(entry);
  });
  const restore = (group: JoinGroupView) => attempt(async () => {
    await setDistinct(group, false);
    await onReload();
  });
  const trash = (file: DocumentRecord) => attempt(async () => {
    const answer = await window.api.deleteBook(file.fileHash, true);
    if (!answer.success) {
      toast.error(answer.error || t("library:duplicates.failed"));
      return;
    }
    setGone((old) => new Set(old).add(file.fileHash));
    if (one && booksOf(one).filter((book) => book.files.some((other) => other !== file)).length < 2) leave(one);
    await onLibraryChanged();
  });

  const groupRow = (entry: BookWithThumbnail) => {
    const { fileHash } = entry;
    const form = editor.forms[fileHash]!;
    const { doubts, sure } = byEntry.get(fileHash)!;
    const cover = editor.covers[fileHash]?.preview ?? editor.thumbnails[fileHash];
    const formats = formatLabels(chosenOf(entry).flatMap((book) => book.files)).join(" · ");
    return (
      <div key={fileHash} className={`flex items-center gap-3 rounded-sm px-2 ${one === entry ? "bg-primary-muted" : "hover:bg-surface-muted"}`}>
        <input
          type="checkbox"
          className={CHECKBOX}
          aria-label={t("library:duplicates.include", { title: form.title })}
          checked={checked.has(fileHash) && canJoin(entry)}
          disabled={!canJoin(entry)}
          onChange={(event) => setChecked(toggle(checked, [fileHash], event.target.checked))}
        />
        <button type="button" aria-pressed={one === entry} onClick={() => editor.select(fileHash)} className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-1.5 text-left">
          <img src={cover ?? defaultCoverSrc({ title: form.title, author: form.author })} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-11 w-[30px] shrink-0 rounded-sm bg-surface-muted object-cover" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium text-foreground">{form.title}</span>
            <span className="block truncate text-xs text-foreground-subtle">{sure ? formats : doubts.map((doubt) => t(DOUBT[doubt])).join(" · ")}</span>
          </span>
          {editor.searching.has(fileHash) && <LoaderCircle size={12} className="shrink-0 animate-spin text-foreground-subtle" aria-hidden />}
        </button>
      </div>
    );
  };
  const fileRow = ({ file, book, label }: (typeof rows)[number]) => {
    const facts = [file.numPages > 1 && t("library:units.pagesAbbrev", { count: file.numPages }), file.fileSize > 0 && formatBytes(file.fileSize, i18n.language)].filter(Boolean).join(" · ");
    return (
      <li key={file.fileHash} className={`group flex h-9 items-center gap-3 rounded-sm px-2 hover:bg-surface-muted ${out.has(book.key) ? "opacity-60" : ""}`}>
        <input
          type="checkbox"
          className={CHECKBOX}
          aria-label={t("library:duplicates.include", { title: file.fileName || file.title })}
          checked={!out.has(book.key)}
          onChange={(event) => setOut(toggle(out, [book.key], !event.target.checked))}
        />
        <span className="w-14 shrink-0 truncate text-xs font-medium text-foreground">{label}</span>
        <span className="min-w-0 flex-1 truncate text-sm text-foreground-muted" title={file.filePath}>
          {formTitle(file)}{file.author && <span className="text-foreground-subtle"> · {file.author}</span>}
        </span>
        <span className="shrink-0 text-xs tabular-nums text-foreground-subtle group-focus-within:hidden group-hover:hidden">{facts}</span>
        {/* Out of sight, but still reached with the keyboard. */}
        <span className="flex w-0 shrink-0 overflow-hidden group-focus-within:w-auto group-hover:w-auto">
          <Tip content={t("library:menu.showInFolder")}>
            <button type="button" aria-label={t("library:menu.showInFolder")} onClick={() => void window.api.showBookInFolder(file.filePath)} className={ROW_ACTION}><FolderOpen size={14} /></button>
          </Tip>
          <Tip content={t("library:duplicates.trash")}>
            <button type="button" aria-label={t("library:duplicates.trash")} onClick={() => setDeleting(file)} className={`${ROW_ACTION} hover:text-destructive`}><Trash2 size={14} /></button>
          </Tip>
        </span>
      </li>
    );
  };
  const summary = one ? [editor.form.publisher, editor.form.publishDate.slice(0, 4), editor.form.isbn].filter(Boolean).join(" · ") : "";

  return (
    <EditorContext.Provider value={editor}>
      <div ref={header} className="flex h-14 shrink-0 items-center gap-2 border-b border-border pl-4 pr-3">
        <Copy size={17} className="shrink-0 text-primary" aria-hidden />
        <h2 id={titleId} className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">{title}</h2>
        {dismissed.length > 0 && (
          <Tip content={t("library:duplicates.dismissed")}>
            <button type="button" aria-pressed={showDismissed} aria-label={t("library:duplicates.dismissed")} onClick={() => setShowDismissed(!showDismissed)} className={`${BUTTON} ${showDismissed ? "border-primary text-primary" : ""}`}>
              <EyeOff size={15} aria-hidden /><span className="tabular-nums">{dismissed.length}</span>
            </button>
          </Tip>
        )}
        <button type="button" data-dialog-close onClick={onClose} title={t("common:actions.close")} aria-label={t("common:actions.close")} className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-sm text-foreground-muted hover:bg-surface-muted hover:text-foreground">
          <X size={16} />
        </button>
      </div>

      <div className="flex min-h-0 flex-1" inert={busy}>
        <aside className="w-64 shrink-0 space-y-3 overflow-y-auto border-r border-border p-2 lg:w-[310px]">
          {children}
          {sections.map(({ id, label, entries }) => {
            const able = entries.filter(canJoin);
            const on = able.filter((entry) => checked.has(entry.fileHash)).length;
            return (
              <section key={id}>
                <label className="flex h-9 cursor-pointer items-center gap-3 px-2">
                  <input
                    type="checkbox"
                    className={CHECKBOX}
                    checked={able.length > 0 && on === able.length}
                    ref={(box) => { if (box) box.indeterminate = on > 0 && on < able.length; }}
                    onChange={(event) => setChecked(toggle(checked, able.map((entry) => entry.fileHash), event.target.checked))}
                  />
                  <span className="text-sm font-medium text-foreground">{label}</span>
                  <span className="text-xs tabular-nums text-foreground-subtle">{entries.length}</span>
                </label>
                {entries.map(groupRow)}
              </section>
            );
          })}
          {showDismissed && dismissed.map((group) => (
            <div key={group.key} className="flex items-center gap-2 rounded-sm px-2 py-1.5">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-foreground-muted">{mainFileOf(group).title}</span>
                <span className="block truncate text-xs text-foreground-subtle">{formatLabels(group.books.flatMap((book) => book.files)).join(" · ")}</span>
              </span>
              <Tip content={t("library:duplicates.restore")}>
                <button type="button" aria-label={t("library:duplicates.restore")} onClick={() => void restore(group)} className="cursor-pointer rounded-sm p-2 text-foreground-muted hover:bg-surface-muted hover:text-foreground"><Eye size={14} /></button>
              </Tip>
            </div>
          ))}
        </aside>
        {one ? (
          <>
            <section key={one.fileHash} className="min-w-0 flex-1 overflow-y-auto px-6 py-5 [overflow-anchor:none]">
              <MainFields action={<WebActions disabled={busy} onSearch={() => setMore(true)} />} />
              <div className="mb-1 mt-6 flex h-8 items-center gap-2">
                <h3 className="text-sm font-medium text-foreground">{t("library:duplicates.groupCount", { count: rows.length })}</h3>
                {byEntry.get(one.fileHash)!.doubts.map((doubt) => <span key={doubt} className="rounded-sm bg-surface-muted px-2 py-0.5 text-xs text-foreground-muted">{t(DOUBT[doubt])}</span>)}
                <button type="button" onClick={() => void dismiss(one)} className="ml-auto flex h-8 cursor-pointer items-center gap-1.5 rounded-sm px-2 text-xs text-foreground-muted hover:bg-surface-muted hover:text-foreground">
                  <EyeOff size={13} aria-hidden />{t("library:duplicates.notSame")}
                </button>
              </div>
              <ul className="-mx-2">{rows.map(fileRow)}</ul>
              <details open={more} onToggle={(event) => setMore(event.currentTarget.open)} className="group/more mt-5 border-t border-border">
                <summary className="flex h-11 cursor-pointer list-none items-center gap-1.5 text-sm font-medium text-foreground-muted hover:text-foreground">
                  <ChevronRight size={14} className="shrink-0 transition-transform group-open/more:rotate-90" aria-hidden />
                  <span className="shrink-0">{t("library:metadata.moreFields")}</span>
                  <span className="ml-2 min-w-0 truncate text-xs font-normal text-foreground-subtle group-open/more:hidden">{summary}</span>
                </summary>
                <OtherFields />
              </details>
            </section>
            <div className="grid w-48 shrink-0 grid-cols-1 lg:w-[230px]"><CoverPanel key={one.fileHash} book={one} /></div>
          </>
        ) : <div className="grid min-w-0 flex-1 place-items-center p-6">{empty}</div>}
      </div>

      <div className="flex h-14 shrink-0 items-center justify-between gap-3 border-t border-border px-4">
        <span className="text-xs tabular-nums text-foreground-subtle">{files > 0 && t("library:duplicates.groupCount", { count: files })}</span>
        <button type="button" disabled={joining.length === 0 || busy} onClick={() => void join()} className={PRIMARY}>
          {busy ? <LoaderCircle size={15} className="animate-spin" aria-hidden /> : <GitMerge size={15} aria-hidden />}
          {joining.length > 0 ? t("library:duplicates.join", { count: joining.length }) : t("library:external.merge")}
        </button>
      </div>
      <ConfirmDialog
        isOpen={deleting !== null}
        title={t("library:duplicates.trash")}
        message={deleting?.fileName || deleting?.title || ""}
        confirmLabel={t("library:duplicates.trash")}
        isDanger
        onConfirm={() => { const file = deleting!; setDeleting(null); void trash(file); }}
        onCancel={() => setDeleting(null)}
      />
    </EditorContext.Provider>
  );
}
