import ReadingEntries from "./logged-books/ReadingEntries";
import { dragLeft } from "../../../utils/dragLeave";
import { useEffect, useRef, useState, type DragEvent, type FormEvent } from "react";
import {
  AlertTriangle, Ban, BookOpen, Check, CircleCheck, FolderOpen, Image, Languages, PanelRightOpen, Pencil, Plus, RefreshCw,
  Send, Shuffle, Sparkles, Trash2, Unlink, WandSparkles, X,
} from "lucide-react";
import toast from "react-hot-toast";
import { splitPeople, splitTags } from "../../../core/library/valueLists";
import { isLearningSourceFormat } from "../../../core/language-learning/learningFormats";
import CoverImage from "../../../components/CoverImage";
import AnimatedModal from "../../../components/ui/AnimatedModal";
import MoreMenu, { type MoreMenuAction } from "../../../components/ui/MoreMenu";
import { Tip } from "../../../components/ui/Tip";
import { useFacetLabels } from "../../../features/library/catalog/useCatalog";
import { isEditableBook } from "../../../features/kindle/deviceSending";
import { useCoverEditing } from "../../../features/library/cover/useCoverEditing";
import MetadataEditor from "../../../features/library/metadata-editor/MetadataEditor";
import { isReaderSupported } from "../../../features/library/model/readerFormats";
import { useSourceNotes } from "../../../features/notes/useNotes";
import type { ReadingTotals } from "../../../features/reading-log/useLoggedBooks";
import { formatDate, formatNumber, useTranslation } from "../../../i18n";
import { getEffectiveReadingStatus, getGroupRating, getGroupReadingStatus, isMergedGroup, READING_STATUS_LABEL_KEYS } from "../../../lib/readingStatus";
import type { Facet } from "../../../core/library/catalog";
import type { BookWithThumbnail, DocumentRecord, ReadingStatus } from "../../../types/LibraryTypes";
import { formatFileSize, getBookFolderLabel, getFileTypeLabel, getTitleWithoutExtension } from "../utils";
import { useLazyThumbnail } from "./BookGrid/useLazyThumbnail";
import Facts from "./details/Facts";
import DetailsPanel, { ACTION, PanelTitle, TOOL } from "./details/panel";
import RatingStars from "./details/RatingStars";
import StatusButtons from "./details/StatusButtons";
import { synopsisText } from "./details/synopsis";

interface BookDetailPanelProps {
  book: BookWithThumbnail;
  /** The formats selected, which the actions are for; all of them otherwise. */
  selectedHashes?: ReadonlySet<string>;
  /** Selects a format, or takes it off. */
  onToggleFile?: (file: BookWithThumbnail) => void;
  onClose: () => void;
  onOpenReader: (book?: BookWithThumbnail) => void;
  onOpenPreview?: (book?: BookWithThumbnail) => void;
  /** Opens the book with its notes (the Caderno) beside it. */
  /** Opens the book in the language-learning reader (.lyceum). */
  onOpenLearning?: (book?: BookWithThumbnail) => void;
  onConvert?: (files: BookWithThumbnail[]) => void;
  onSendToKindle?: (files: BookWithThumbnail[]) => void;
  onDelete?: (deletedFileHash: string) => void | Promise<void>;
  onDissolve?: (book: BookWithThumbnail) => void | Promise<void>;
  onRemoveVariant?: (book: BookWithThumbnail) => Promise<boolean>;
  onRefresh: (preferredFileHash?: string) => void | Promise<void>;
  /** Shows the books that share this tag, author or series. */
  onFilterFacet?: (facet: Facet, value: string) => void;
  readOnly?: boolean;
  previewOpen?: boolean;
  /** What the reading log holds about this book. */
  readingTotals?: ReadingTotals;
  /** The same book in the library, for one of a device. */
  libraryFile?: DocumentRecord;
  onShowLibraryFile?: (file: DocumentRecord) => void;
  /** The book of the reading log it is, when something was logged. */
  loggedBookId?: string | null;
}

type EditMode = "title" | "author" | null;
interface Vocabulary { hasIndex: boolean; totalWords: number; uniqueWords: number }

const MINUTES_IN_HOUR = 60;
const LINK = "cursor-pointer rounded-sm hover:text-primary hover:underline";
const DIALOG = "w-full max-w-md rounded-sm border border-border bg-surface p-6";

/** Names of the formats, numbered when a book has two files of the same one. */
function formatLabels(files: BookWithThumbnail[]): string[] {
  const names = files.map((file) => getFileTypeLabel(file.fileType, file.filePath));
  return names.map((name, index) => (
    names.filter((other) => other === name).length > 1 ? `${name} ${names.slice(0, index + 1).filter((other) => other === name).length}` : name
  ));
}

/** Files keep the date of a book as a year, a day or a moment. */
function publicationDate(value: string, locale: string | undefined): string {
  const day = /^(\d{4})-(\d\d)-(\d\d)/.exec(value);
  if (!day) return value;
  return day[2] === "01" && day[3] === "01" ? day[1]! : formatDate(new Date(`${day[0]}T12:00:00`), locale);
}

function readingTime(minutes: number): string {
  return minutes < MINUTES_IN_HOUR ? `${minutes} min` : `${Math.floor(minutes / MINUTES_IN_HOUR)} h ${minutes % MINUTES_IN_HOUR} min`;
}

/** Everything about one book. Its formats are buttons that select them; status and rating belong to the whole book. */
export default function BookDetailPanel({
  book, selectedHashes, onToggleFile, onClose, onOpenReader, onOpenPreview, onOpenLearning, onConvert, onSendToKindle, onDelete, onDissolve,
  onRemoveVariant, onRefresh, onFilterFacet, readOnly = false, previewOpen = false, readingTotals, loggedBookId, libraryFile, onShowLibraryFile,
}: BookDetailPanelProps) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage;
  const facetLabels = useFacetLabels();
  const files = book.mergedBooks?.length ? book.mergedBooks : [book];
  const labels = formatLabels(files);
  const bookKey = String(book.bookId || book.id);

  /** Of a device only the file can be changed; status, stars and the rest are of the library. */
  const canEdit = !readOnly || isEditableBook(book.fileHash);
  /** The formats the actions are for. */
  const selected = files.filter((item) => selectedHashes?.has(item.fileHash));
  const chosen = selected.length > 0 ? selected : files;
  // The panel shows the last format selected, until another book is.
  const [shown, setShown] = useState({ bookKey, hash: book.fileHash });
  const wanted = shown.bookKey === bookKey ? shown.hash : book.fileHash;
  const file = chosen.find((item) => item.fileHash === wanted) ?? chosen.find((item) => item.fileHash === book.fileHash) ?? chosen[0]!;
  const latestBook = useRef(bookKey);
  latestBook.current = bookKey;
  /** After something slow: the user may be on another book by now. */
  const showChanged = (hash: string) => { if (latestBook.current === bookKey) setShown({ bookKey, hash }); };
  const toggleFile = (item: BookWithThumbnail) => {
    if (!chosen.includes(item)) setShown({ bookKey, hash: item.fileHash });
    onToggleFile?.(item);
  };

  // ── Status and rating ────────────────────────────────────────────────────
  // A merged book is shown as one book, so both are written to all its files.
  const together = isMergedGroup(book) && files.length > 1;
  const targets = together ? files : [file];
  const savedStatus = together ? getGroupReadingStatus(book) : getEffectiveReadingStatus(file);
  const savedRating = together ? getGroupRating(book) : Math.max(0, Math.min(10, Number(file.rating) || 0));
  const target = `${bookKey}|${together ? "" : file.fileHash}`;
  /** What was just chosen, while it is being written. */
  const [pending, setPending] = useState<{ target: string; status?: ReadingStatus; rating?: number } | null>(null);
  const status = (pending?.target === target ? pending.status : undefined) ?? savedStatus;
  const rating = (pending?.target === target ? pending.rating : undefined) ?? savedRating;

  const changeStatus = async (next: ReadingStatus) => {
    setPending({ target, status: next });
    try {
      let failed = false;
      for (const item of targets) {
        const result = await window.api.updateReadingStatus(item.fileHash, next);
        if (result && result.success === false) failed = true;
      }
      await onRefresh(file.fileHash);
      if (failed) toast.error(t("library:detail.updateStatusFailed"));
    } catch {
      toast.error(t("library:detail.updateStatusFailed"));
    } finally {
      setPending(null);
    }
  };
  const changeRating = async (next: number) => {
    setPending({ target, rating: next });
    try {
      for (const item of targets) await window.api.updateRating(item.fileHash, next);
      await onRefresh(file.fileHash);
    } catch {
      toast.error(t("library:detail.updateRatingFailed"));
    } finally {
      setPending(null);
    }
  };

  // ── Cover ────────────────────────────────────────────────────────────────
  const [editorOpen, setEditorOpen] = useState(false);
  /** The editor opens in this field. */
  const [editedField, setEditedField] = useState<"subject" | undefined>(undefined);
  const [searchCovers, setSearchCovers] = useState(false);
  const [draggingOver, setDraggingOver] = useState(false);
  const coverSrc = useLazyThumbnail(file);
  const cover = useCoverEditing({
    onSearchWeb: () => { setSearchCovers(true); setEditorOpen(true); },
    onChanged: async (hash) => {
      showChanged(hash);
      await onRefresh(hash);
    },
  });
  const coverActions = cover.actionsFor(file);
  const dropCover = (event: DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setDraggingOver(false);
    const image = event.dataTransfer.files[0];
    if (!image) return;
    if (!/\.(jpe?g|png)$/i.test(image.name)) {
      toast.error(t("library:detail.toasts.unsupportedImageFormat"));
      return;
    }
    cover.startWith(file, window.api.getPathForFile(image));
  };

  // ── Vocabulary and notes ─────────────────────────────────────────────────
  const notes = useSourceNotes(file.fileHash);
  const [vocabulary, setVocabulary] = useState<(Vocabulary & { hash: string }) | null>(null);
  const [extracting, setExtracting] = useState(false);
  useEffect(() => {
    if (file.fileType !== "epub") return;
    let canceled = false;
    void window.api.getVocabularyStats(file.fileHash).then((stats: Vocabulary | null) => {
      if (!canceled) setVocabulary(stats && { ...stats, hash: file.fileHash });
    }).catch(() => undefined);
    return () => { canceled = true; };
  }, [file.fileHash, file.fileType]);
  const words = vocabulary?.hash === file.fileHash && vocabulary.hasIndex ? vocabulary : null;

  const extractVocabulary = async () => {
    setExtracting(true);
    try {
      const result = await window.api.extractVocabulary(file.fileHash);
      if (!result.success) {
        toast.error(result.error || t("library:detail.toasts.vocabularyFailed"));
        return;
      }
      toast.success(t("library:detail.toasts.vocabularyExtracted", { count: result.uniqueWords ?? 0 }));
      setVocabulary({ hash: file.fileHash, hasIndex: true, totalWords: result.totalWords || 0, uniqueWords: result.uniqueWords || 0 });
      await onRefresh(file.fileHash);
    } catch {
      toast.error(t("library:detail.toasts.vocabularyFailed"));
    } finally {
      setExtracting(false);
    }
  };

  // ── Title and author, changed in place ───────────────────────────────────
  const [editMode, setEditMode] = useState<EditMode>(null);
  const [editValue, setEditValue] = useState("");
  const [saving, setSaving] = useState(false);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    setEditMode(null);
    setExpanded(false);
  }, [bookKey, file.fileHash]);

  const title = getTitleWithoutExtension(file.title, file.fileType);
  const startEdit = (mode: "title" | "author") => {
    setEditValue(mode === "title" ? title : file.author || "");
    setEditMode(mode);
  };
  const saveEdit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    if (editMode === "title" && !editValue.trim()) {
      toast.error(t("library:detail.toasts.emptyTitle"));
      return;
    }
    setSaving(true);
    try {
      const value = editValue.trim();
      // Writing a file changes its hash, so all are saved at once and followed by the answer.
      const { items } = await window.api.saveMetadata(chosen.map((item) => ({ fileHash: item.fileHash, patch: editMode === "title" ? { title: value } : { author: value } })));
      const hashOf = (item: BookWithThumbnail) => items.find((entry) => entry.from === item.fileHash)?.fileHash ?? item.fileHash;
      const nextHash = hashOf(file);
      if (editMode === "title" && !readOnly) {
        for (const item of chosen) {
          const renamed = await window.api.renameBook(hashOf(item), value, item.author || "");
          if (!renamed.success) {
            toast.error(renamed.error || t("library:detail.toasts.renameFailed"));
            return;
          }
        }
      }
      const kept = items.find((entry) => entry.outcome === "library" && entry.warnings.length > 0);
      if (items.some((entry) => entry.outcome === "pending")) toast.success(t("library:metadata.toasts.savedPending"));
      else if (kept) toast(t("library:metadata.toasts.savedLibraryOnly", { reason: kept.warnings[0]! }), { icon: "⚠️", duration: 7000 });
      else toast.success(t("library:detail.toasts.metadataWritten"));
      setEditMode(null);
      showChanged(nextHash);
      await onRefresh(nextHash);
    } catch {
      toast.error(t("library:detail.toasts.updateFailed"));
    } finally {
      setSaving(false);
    }
  };

  // ── Removing ─────────────────────────────────────────────────────────────
  /** The dialogs keep the files they were opened for. */
  const [removing, setRemoving] = useState<BookWithThumbnail[]>([]);
  const [deleteFromDisk, setDeleteFromDisk] = useState(false);
  const [dissolving, setDissolving] = useState<BookWithThumbnail | null>(null);
  const remove = async () => {
    let last: string | undefined;
    for (const item of removing) {
      const result = await window.api.deleteBook(item.fileHash, deleteFromDisk);
      if (!result.success) {
        toast.error(t("library:detail.toasts.removeError", { message: result.error }));
        if (last) await onDelete?.(last);
        return;
      }
      last = item.fileHash;
    }
    if (!last) return;
    toast.success(t(deleteFromDisk ? "library:detail.toasts.deletedFromDisk" : "library:detail.toasts.removedFromLibrary"));
    setRemoving([]);
    setDeleteFromDisk(false);
    await onDelete?.(last);
  };
  const separate = async () => {
    let last: string | undefined;
    for (const item of chosen) {
      if (!(await onRemoveVariant?.(item))) break;
      last = item.fileHash;
    }
    if (!last) return;
    toast.success(t("library:detail.toasts.removedFromGroup"));
    await onDelete?.(last);
  };

  const learningPackage = file.fileType === "lyceum";
  const readable = learningPackage || isReaderSupported(file.filePath, file.fileType);
  const formatLabel = getFileTypeLabel(file.fileType, file.filePath);
  const chosenLabel = chosen.map((item) => labels[files.indexOf(item)]).join(", ");
  const synopsis = synopsisText(file.description);
  const tags = splitTags(file.subject);
  const incomplete = canEdit && (!file.author || !synopsis || !file.thumbnailPath);
  const language = file.language ? facetLabels.value("language", file.language) : "";
  const subject = file.mainSubject ? facetLabels.value("mainSubject", file.mainSubject) : "";

  const day = (value: string) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "-" : formatDate(date, locale);
  };

  const menu = [
    onConvert && { id: "convert", title: t("library:detail.convert"), icon: <Shuffle size={14} />, onClick: () => onConvert(chosen) },
    !readOnly && onSendToKindle && { id: "kindle", title: t("library:details.sendToKindle"), icon: <Send size={14} />, onClick: () => onSendToKindle(chosen) },
    !readOnly && file.fileType === "epub" && {
      id: "vocabulary", title: t(words ? "library:detail.updateVocabulary" : "library:detail.extractVocabulary"), disabled: extracting,
      icon: extracting ? <RefreshCw size={14} className="animate-spin" /> : <Sparkles size={14} />, onClick: () => void extractVocabulary(),
    },
    { id: "folder", title: t("library:detail.openFolder"), icon: <FolderOpen size={14} />, onClick: () => void window.api.showBookInFolder(file.filePath) },
    !readOnly && { id: "not-a-book", title: t(READING_STATUS_LABEL_KEYS.not_a_book), icon: <Ban size={14} />, checked: status === "not_a_book", onClick: () => void changeStatus(status === "not_a_book" ? "unknown" : "not_a_book") },
    !readOnly && chosen.length < files.length && onRemoveVariant && { id: "separate", title: t("library:detail.separateVariant", { format: chosenLabel }), icon: <Unlink size={14} />, onClick: () => void separate() },
    !readOnly && files.length > 1 && onDissolve && book.bookId && { id: "dissolve", title: t("library:detail.dissolveKeepFiles"), icon: <Unlink size={14} />, onClick: () => setDissolving(book) },
    !readOnly && { id: "remove", title: chosen.length < files.length ? t("library:detail.removeVariant", { format: chosenLabel }) : t("common:actions.remove"), icon: <Trash2 size={14} />, onClick: () => setRemoving(chosen) },
  ].filter((action) => typeof action === "object" && action !== null) as MoreMenuAction[];

  const editForm = (
    <form onSubmit={(event) => void saveEdit(event)} className="flex w-full items-center gap-1">
      <input
        type="text"
        value={editValue}
        autoFocus
        aria-label={t(editMode === "title" ? "library:detail.titleLabel" : "common:fields.author")}
        placeholder={editMode === "author" ? t("library:detail.authorPlaceholder") : undefined}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => setEditValue(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setEditMode(null); } }}
        className="h-8 min-w-0 flex-1 rounded-sm border border-border-strong bg-surface-muted px-2 text-sm text-foreground focus:border-primary focus:outline-none"
      />
      <button type="submit" disabled={saving} title={t("common:actions.save")} aria-label={t("common:actions.save")} className={TOOL}><Check size={16} /></button>
      <button type="button" onClick={() => setEditMode(null)} title={t("common:actions.cancel")} aria-label={t("common:actions.cancel")} className={TOOL}><X size={16} /></button>
    </form>
  );
  const pencil = (mode: "title" | "author") => canEdit && (
    <button
      type="button"
      onClick={() => startEdit(mode)}
      title={t(mode === "title" ? "library:detail.editTitle" : "library:detail.editAuthor")}
      aria-label={t(mode === "title" ? "library:detail.editTitle" : "library:detail.editAuthor")}
      className="absolute ml-1 inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-sm align-middle text-foreground-subtle opacity-0 transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover/line:opacity-100"
    >
      <Pencil size={13} />
    </button>
  );

  return (
    <DetailsPanel
      onClose={onClose}
      heading={files.length === 1 ? <PanelTitle>{formatLabel}</PanelTitle> : (
        <div role="group" aria-label={t("library:detail.formats")} className="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none]">
          {files.map((item, index) => (
            <button
              key={item.fileHash}
              type="button"
              aria-pressed={chosen.includes(item)}
              aria-label={`${labels[index]}: ${item.fileName || item.title}`}
              title={item.fileName || item.filePath}
              onClick={() => toggleFile(item)}
              className={`h-7 shrink-0 cursor-pointer whitespace-nowrap rounded-sm px-2.5 text-xs font-medium transition-colors ${
                chosen.includes(item) ? "bg-primary text-primary-foreground hover:bg-primary-hover" : "bg-surface-muted text-foreground-subtle hover:text-foreground"
              }`}
            >
              {labels[index]}
            </button>
          ))}
        </div>
      )}
      tools={<>
        {canEdit && (
          <button type="button" onClick={() => setEditorOpen(true)} title={`${t("library:metadata.title")} (F2)`} aria-label={t("library:metadata.title")} className={TOOL}>
            <Pencil size={15} />
          </button>
        )}
        <MoreMenu actions={menu} label={t("library:folderTree.moreActions")} buttonClassName={TOOL} iconSize={16} />
      </>}
    >
      <div className="space-y-4 @xl:grid @xl:grid-cols-[216px_minmax(0,1fr)] @xl:gap-6 @xl:space-y-0">
        <div className="flex flex-col items-center gap-3">
          <div
            className={`group relative aspect-[2/3] w-54 max-w-full overflow-hidden rounded-sm bg-surface-muted shadow-lg ${draggingOver ? "ring-2 ring-inset ring-primary" : ""}`}
            onDragOver={(event) => { if (!canEdit) return; event.preventDefault(); event.stopPropagation(); setDraggingOver(true); }}
            onDragLeave={(event) => { if (dragLeft(event)) setDraggingOver(false); }}
            onDrop={canEdit ? dropCover : undefined}
          >
            <CoverImage src={coverSrc} alt={title} />
            {file.processingStatus === "processing" && (
              <div className="absolute inset-0 flex items-center justify-center bg-backdrop"><RefreshCw size={24} className="animate-spin text-foreground" /></div>
            )}
            {draggingOver && (
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-overlay text-sm font-medium text-primary">
                <Image size={28} aria-hidden />
                {t("library:detail.dropToSetCover")}
              </div>
            )}
            {canEdit && !draggingOver && (
              <MoreMenu
                actions={coverActions}
                label={t("library:detail.editCover")}
                buttonClassName="absolute bottom-2 right-2 flex h-8 w-8 cursor-pointer items-center justify-center rounded-sm border border-border bg-surface text-foreground opacity-0 shadow-md transition-opacity hover:bg-surface-muted focus-visible:opacity-100 group-hover:opacity-100 aria-expanded:opacity-100"
              >
                <Image size={15} aria-hidden />
              </MoreMenu>
            )}
          </div>
          <RatingStars value={rating} onChange={readOnly ? undefined : (value) => void changeRating(value)} />
        </div>

        <div className="min-w-0 space-y-4">
          <div className="space-y-1 text-center @xl:text-left">
            {editMode === "title" ? editForm : (
              <h3 className="group/line break-words text-xl font-semibold leading-tight text-foreground">
                {title}{pencil("title")}
              </h3>
            )}
            {file.subtitle && <p className="text-sm text-foreground-muted">{file.subtitle}</p>}
            {editMode === "author" ? editForm : (
              <p className="group/line text-sm text-foreground-muted">
                {file.author
                  ? splitPeople(file.author).map((name, index) => (
                    <span key={name}>
                      {index > 0 && ", "}
                      {onFilterFacet ? <button type="button" className={LINK} onClick={() => onFilterFacet("author", name)}>{name}</button> : name}
                    </span>
                  ))
                  : <span className="text-foreground-subtle">{t("library:metadata.noAuthor")}</span>}
                {pencil("author")}
              </p>
            )}
            {file.series && (
              <p className="text-xs text-foreground-subtle">
                {onFilterFacet ? <button type="button" className={LINK} onClick={() => onFilterFacet("series", file.series!)}>{file.series}</button> : file.series}
                {file.seriesIndex && ` · ${file.seriesIndex}`}
              </p>
            )}
          </div>

          {file.processingStatus === "failed" && (
            <Tip content={t("library:detail.corruptedHint")}>
              <p tabIndex={0} className="flex items-center gap-2 rounded-sm bg-warning-muted px-3 py-2 text-xs font-medium text-warning">
                <AlertTriangle size={14} className="shrink-0" aria-hidden />
                {t("library:detail.corrupted")}
              </p>
            </Tip>
          )}

          {libraryFile && (
            <button type="button" onClick={() => onShowLibraryFile?.(libraryFile)} title={libraryFile.fileName ?? undefined} className="flex w-full cursor-pointer items-center gap-2 rounded-sm bg-success-muted px-3 py-2 text-left text-xs text-foreground hover:ring-1 hover:ring-inset hover:ring-success">
              <CircleCheck size={15} className="shrink-0 text-success" aria-hidden />
              <span className="min-w-0 flex-1 truncate">{t("library:usb.inLibrary")}: {getTitleWithoutExtension(libraryFile.title, libraryFile.fileType)}</span>
              <span className="shrink-0 uppercase text-foreground-subtle">{libraryFile.fileType}</span>
            </button>
          )}

          {!readOnly && <StatusButtons value={status} onChange={(next) => void changeStatus(next)} />}

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => (learningPackage && onOpenLearning ? onOpenLearning(file) : onOpenReader(file))}
              disabled={!readable}
              className="flex h-10 min-w-0 flex-1 cursor-pointer items-center justify-center gap-2 rounded-sm bg-primary px-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:bg-surface-muted disabled:text-foreground-subtle"
            >
              <BookOpen size={16} className="shrink-0" aria-hidden />
              <span className="truncate">
                {!readable ? t("library:detail.unsupportedFormat")
                  : file.currentPage > 1 ? t("library:details.continueAt", { page: formatNumber(file.currentPage, locale) }) : t("library:detail.startReading")}
              </span>
            </button>
            {file.filePath && (
              <Tip content={t("library:menu.showInFolder")}>
                <button type="button" aria-label={t("library:menu.showInFolder")} onClick={() => void window.api.showBookInFolder(file.filePath)} className={ACTION}><FolderOpen size={16} /></button>
              </Tip>
            )}
            {onOpenLearning && !learningPackage && isLearningSourceFormat(String(file.fileType)) && (
              <Tip content={t("library:detail.openForLearning")}>
                <button type="button" aria-label={t("library:detail.openForLearning")} onClick={() => onOpenLearning(file)} className={ACTION}><Languages size={16} /></button>
              </Tip>
            )}
            {onOpenPreview && !learningPackage && (
              <Tip content={t(previewOpen ? "library:detail.closePreview" : "library:detail.openPreview")}>
                <button type="button" disabled={!readable} aria-pressed={previewOpen} aria-label={t(previewOpen ? "library:detail.closePreview" : "library:detail.openPreview")} onClick={() => onOpenPreview(file)} className={ACTION}><PanelRightOpen size={16} /></button>
              </Tip>
            )}
          </div>

          {synopsis && (
            <div>
              <p className={`whitespace-pre-line text-sm leading-relaxed text-foreground-muted ${expanded ? "" : "line-clamp-4"}`}>{synopsis}</p>
              {synopsis.length > 200 && (
                <button type="button" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)} className="mt-1 cursor-pointer text-xs font-medium text-primary hover:underline">
                  {t(expanded ? "library:details.showLess" : "library:details.showMore")}
                </button>
              )}
            </div>
          )}

          {(tags.length > 0 || !incomplete) && !(!canEdit && tags.length === 0) && (
            <div className="flex flex-wrap gap-1.5">
              {tags.map((tag) => (onFilterFacet
                ? <button key={tag} type="button" onClick={() => onFilterFacet("tag", tag)} className="max-w-full cursor-pointer truncate rounded-sm bg-surface-muted px-2 py-1 text-xs text-foreground-muted transition-colors hover:text-primary">{tag}</button>
                : <span key={tag} className="max-w-full truncate rounded-sm bg-surface-muted px-2 py-1 text-xs text-foreground-muted">{tag}</span>))}
              {canEdit && (
                <button type="button" onClick={() => { setEditedField("subject"); setEditorOpen(true); }} title={t("library:details.addTags")} aria-label={t("library:details.addTags")} className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-sm text-foreground-subtle hover:bg-surface-muted hover:text-foreground">
                  <Plus size={14} />
                </button>
              )}
            </div>
          )}

          {incomplete && (
            <button type="button" onClick={() => { setSearchCovers(true); setEditorOpen(true); }} className="flex h-9 w-full cursor-pointer items-center justify-center gap-2 rounded-sm border border-dashed border-border-strong text-xs text-foreground-muted transition-colors hover:border-primary hover:text-primary">
              <WandSparkles size={14} aria-hidden />
              {t("library:details.findMetadata")}
            </button>
          )}
        </div>
      </div>

      <Facts facts={[
        file.numPages > 0 && { label: t("library:list.columns.pages"), value: formatNumber(file.numPages, locale) },
        file.fileSize > 0 && { label: t("library:list.columns.size"), value: formatFileSize(file.fileSize) },
        file.publisher && { label: t("library:list.columns.publisher"), value: file.publisher },
        file.publishDate && { label: t("library:list.columns.published"), value: publicationDate(file.publishDate, locale) },
        language && { label: t("library:list.columns.language"), value: language },
        subject && { label: t("library:catalog.facets.mainSubject"), value: subject },
        file.translator && { label: t("library:metadata.fields.translator"), value: file.translator },
        file.isbn && { label: "ISBN", value: file.isbn },
        readingTotals && readingTotals.pages > 0 && { label: t("library:external.pagesRead"), value: formatNumber(readingTotals.pages, locale) },
        readingTotals && readingTotals.minutes > 0 && { label: t("library:external.timeRead"), value: readingTime(readingTotals.minutes) },
        readingTotals?.last && { label: t("library:external.lastReading"), value: day(`${readingTotals.last.slice(0, 10)}T12:00:00`) },
        notes.length > 0 && { label: t("common:fields.notes"), value: formatNumber(notes.length, locale) },
        words && { label: t("library:detail.uniqueWords"), value: formatNumber(words.uniqueWords, locale), title: `${formatNumber(words.uniqueWords, locale)} / ${formatNumber(words.totalWords, locale)}` },
        { label: t("library:detail.addedOn"), value: day(file.importedAt || file.createdAt) },
        file.currentPage > 1 && { label: t("library:metadata.opened"), value: day(file.lastOpenedAt) },
        { label: t("library:detail.location"), value: getBookFolderLabel(file.filePath), title: file.filePath },
        file.fileName && { label: t("library:detail.file"), value: file.fileName, wide: true },
      ]} />
      {loggedBookId && <div className="mt-4"><ReadingEntries key={loggedBookId} bookId={loggedBookId} /></div>}

      {cover.dialog}
      <MetadataEditor
        open={editorOpen}
        books={[{ ...file, rating }]}
        searchNow={searchCovers}
        startAt={editedField}
        onClose={() => { setEditorOpen(false); setSearchCovers(false); setEditedField(undefined); }}
        onSaved={(hashes) => {
          const nextHash = hashes.get(file.fileHash) ?? file.fileHash;
          showChanged(nextHash);
          void onRefresh(nextHash);
        }}
      />
      <AnimatedModal open={removing.length > 0} ariaLabel={t("library:detail.confirmRemoval")} onBackdropClick={() => setRemoving([])} backdropClassName="px-4" className={DIALOG}>
        <h3 className="mb-2 text-base font-medium">{t("library:detail.removeTitle")}</h3>
        <p className="mb-4 text-sm text-foreground-muted">{t("library:detail.removeVariantConfirm", { title: removing.map((item) => item.fileName || item.title).join(", ") || title })}</p>
        <label className="mb-4 flex cursor-pointer items-center gap-2 text-sm text-foreground">
          <input type="checkbox" checked={deleteFromDisk} onChange={(event) => setDeleteFromDisk(event.target.checked)} className="h-4 w-4 cursor-pointer accent-primary" />
          {t("library:detail.deleteFileAlso")}
        </label>
        <div className="flex justify-end gap-3">
          <button type="button" onClick={() => setRemoving([])} className="cursor-pointer rounded-sm bg-surface-muted px-4 py-2 text-sm transition-colors hover:bg-border-strong">{t("common:actions.cancel")}</button>
          <button type="button" onClick={() => void remove()} className="cursor-pointer rounded-sm bg-destructive px-4 py-2 text-sm font-medium text-destructive-foreground transition-colors hover:bg-destructive-hover">{t("common:actions.delete")}</button>
        </div>
      </AnimatedModal>
      <AnimatedModal open={dissolving !== null} ariaLabel={t("library:detail.dissolveAria")} onBackdropClick={() => setDissolving(null)} backdropClassName="px-4" className={DIALOG}>
        <h3 className="mb-2 text-base font-medium">{t("library:detail.dissolveTitle")}</h3>
        <p className="mb-4 text-sm text-foreground-muted">{t("library:detail.dissolveBody", { count: dissolving?.mergedBooks?.length ?? files.length })}</p>
        <div className="flex justify-end gap-3">
          <button type="button" onClick={() => setDissolving(null)} className="cursor-pointer rounded-sm bg-surface-muted px-4 py-2 text-sm hover:bg-border-strong">{t("common:actions.cancel")}</button>
          <button type="button" onClick={() => { const target = dissolving!; setDissolving(null); void onDissolve?.(target); }} className="cursor-pointer rounded-sm bg-destructive px-4 py-2 text-sm font-medium text-destructive-foreground hover:bg-destructive-hover">{t("library:detail.dissolve")}</button>
        </div>
      </AnimatedModal>
    </DetailsPanel>
  );
}
