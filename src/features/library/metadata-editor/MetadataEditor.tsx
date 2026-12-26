import { useEffect, useId, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { LoaderCircle, RotateCcw, Save, Search, WandSparkles, X } from "lucide-react";
import toast from "react-hot-toast";
import ConfirmDialog from "../../../components/ConfirmDialog";
import AnimatedModal from "../../../components/ui/AnimatedModal";
import { Tip } from "../../../components/ui/Tip";
import { useTranslation } from "../../../i18n";
import type { BookWithThumbnail } from "../../../types/LibraryTypes";
import AboutBook, { type ReadingPlace } from "./AboutBook";
import BookList from "./BookList";
import CoverPanel from "./CoverPanel";
import Fields, { idOf } from "./fields";
import type { Field } from "./model";
import { saveEditor } from "./save";
import { EditorContext, useEditor } from "./useEditor";

interface MetadataEditorProps {
  open: boolean;
  /** One book, or many to edit together. Read when the editor opens. */
  books: readonly BookWithThumbnail[];
  /** Looks for the book as soon as it opens. */
  searchNow?: boolean;
  /** The field to write in first, instead of the search. */
  startAt?: Field;
  /** Where the reader is, when the book is open in it. */
  place?: ReadingPlace;
  onClose: () => void;
  /** Where each saved file went: writing in it changes its hash. */
  onSaved: (hashes: ReadonlyMap<string, string>) => void;
}

const PRIMARY = "flex h-9 shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-sm bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50";

export default function MetadataEditor({ open, ...props }: MetadataEditorProps) {
  const titleId = useId();
  const [dirty, setDirty] = useState(false);
  const [asking, setAsking] = useState(false);
  const [saving, setSaving] = useState(false);
  const { t } = useTranslation();
  const close = () => { setAsking(false); setDirty(false); props.onClose(); };
  const askToClose = () => (dirty ? setAsking(true) : close());
  return (
    <>
      <AnimatedModal
        open={open && props.books.length > 0}
        ariaLabelledBy={titleId}
        onBackdropClick={saving ? undefined : askToClose}
        backdropClassName="p-4"
        className={`flex h-[800px] max-h-full w-full flex-col overflow-hidden rounded-sm border border-border bg-background shadow-2xl ${props.books.length > 1 ? "max-w-[1240px]" : "max-w-[1060px]"}`}
      >
        <EditorBody {...props} titleId={titleId} onDirty={setDirty} saving={saving} setSaving={setSaving} onAskToClose={askToClose} onDone={close} />
      </AnimatedModal>
      <ConfirmDialog
        isOpen={open && asking}
        title={t("library:metadata.discardTitle")}
        message={t("library:metadata.discardMessage")}
        confirmLabel={t("library:metadata.discard")}
        isDanger
        onConfirm={close}
        onCancel={() => setAsking(false)}
      />
    </>
  );
}

function EditorBody({ books, searchNow, startAt, place, onSaved, titleId, onDirty, saving, setSaving, onAskToClose, onDone }: Omit<MetadataEditorProps, "open" | "onClose"> & {
  titleId: string; onDirty: (dirty: boolean) => void; saving: boolean; setSaving: (saving: boolean) => void; onAskToClose: () => void; onDone: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const editor = useEditor(books);
  const { one, changed, progress } = editor;
  const untitled = changed.find((book) => !editor.forms[book.fileHash]!.title.trim());
  const dirty = changed.length > 0;
  useEffect(() => onDirty(dirty), [dirty, onDirty]);
  const searched = useRef(false);
  useEffect(() => {
    if (!searchNow || searched.current) return;
    searched.current = true;
    void editor.search();
  }, [editor, searchNow]);
  useEffect(() => {
    if (!startAt) return;
    const field = document.getElementById(idOf(startAt));
    field?.focus({ preventScroll: true });
    field?.scrollIntoView({ block: "center" });
  }, [startAt]);
  // A button that disables itself drops the focus out of the dialog, and Escape with it.
  const header = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const focused = document.activeElement;
    if (!focused || focused === document.body || focused.matches(":disabled")) header.current?.closest<HTMLElement>("[role=dialog]")?.focus({ preventScroll: true });
  }, [dirty, editor.gaps, progress, saving]);

  const save = async () => {
    if (untitled) {
      editor.select(untitled.fileHash);
      toast.error(t("library:metadata.emptyTitle"));
      return;
    }
    setSaving(true);
    try {
      const hashes = await saveEditor(editor);
      onDone();
      onSaved(hashes);
      void queryClient.invalidateQueries({ queryKey: ["catalog"] });
      void queryClient.invalidateQueries({ queryKey: ["books"] });
    } catch {
      toast.error(t("library:metadata.saveFailed"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <EditorContext.Provider value={editor}>
      <form
        ref={header}
        className="flex h-14 shrink-0 items-center gap-2 border-b border-border pl-4 pr-3"
        onSubmit={(event) => { event.preventDefault(); void editor.search(); }}
      >
        <h2 id={titleId} className="shrink-0 text-sm font-semibold text-foreground">{t("library:metadata.title")}</h2>
        <span className="ml-1 min-w-0 flex-1 truncate text-xs text-foreground-subtle">
          {one ? one.fileName ?? one.filePath?.split(/[/\\]/).pop() : t("library:metadata.books", { count: editor.books.length })}
        </span>
        {one && (
          <input
            key={one.fileHash}
            autoFocus={editor.books.length === 1 && !startAt}
            type="text"
            value={editor.query}
            onChange={(event) => editor.setQuery(event.target.value)}
            onFocus={(event) => event.target.select()}
            placeholder={t("library:metadata.searchPlaceholder")}
            aria-label={t("library:metadata.searchPlaceholder")}
            className="h-9 w-72 min-w-0 rounded-sm border border-border bg-input px-3 text-sm text-foreground outline-none placeholder:text-input-placeholder focus:border-primary"
          />
        )}
        <button type="submit" disabled={Boolean(progress) || saving} className={`${PRIMARY} min-w-28`}>
          {progress ? <LoaderCircle size={15} className="animate-spin" aria-hidden /> : <Search size={15} aria-hidden />}
          {progress && progress.total > 1 ? `${progress.done}/${progress.total}` : one ? t("library:metadata.search") : t("library:metadata.searchAll")}
        </button>
        <Tip content={t("library:metadata.fillHint")}>
          <button
            type="button"
            disabled={!editor.canFill || Boolean(progress) || saving}
            onClick={() => void editor.fill()}
            className="flex h-9 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-sm border border-border bg-surface px-3 text-sm text-foreground transition-colors hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-40"
          >
            <WandSparkles size={15} aria-hidden />
            {t("library:metadata.fill")}
            {editor.gaps > 0 && <span className="tabular-nums text-foreground-subtle">{editor.gaps}</span>}
          </button>
        </Tip>
        <button type="button" data-dialog-close onClick={onAskToClose} disabled={saving} title={t("common:actions.close")} aria-label={t("common:actions.close")} className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-sm text-foreground-muted hover:bg-surface-muted hover:text-foreground">
          <X size={16} />
        </button>
      </form>

      <div className="flex min-h-0 flex-1" inert={saving}>
        {editor.books.length > 1 && <div className="grid w-52 shrink-0 grid-cols-1 lg:w-[250px]"><BookList /></div>}
        <section key={one?.fileHash ?? "all"} className="min-w-0 flex-1 overflow-y-auto px-5 py-4 [overflow-anchor:none]"><Fields />{one && <AboutBook book={one} place={place} />}</section>
        {one && <div className="grid w-48 shrink-0 grid-cols-1 lg:w-[230px]"><CoverPanel key={one.fileHash} book={one} /></div>}
      </div>

      <div className="flex h-14 shrink-0 items-center justify-between gap-3 border-t border-border px-4">
        <button type="button" onClick={editor.reset} disabled={changed.length === 0 || saving} className="flex h-9 cursor-pointer items-center gap-1.5 rounded-sm px-2 text-sm text-foreground-muted hover:bg-surface-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40">
          <RotateCcw size={14} aria-hidden />
          {t("library:metadata.original")}
        </button>
        <button type="button" disabled={changed.length === 0 || saving} onClick={() => void save()} className={PRIMARY}>
          {saving ? <LoaderCircle size={15} className="animate-spin" aria-hidden /> : <Save size={15} aria-hidden />}
          {editor.books.length > 1 && changed.length > 0 ? t("library:metadata.saveBooks", { count: changed.length }) : t("common:actions.save")}
        </button>
      </div>
    </EditorContext.Provider>
  );
}
