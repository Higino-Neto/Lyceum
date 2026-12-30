import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Folder, FolderSearch, Loader2 } from "lucide-react";
import toast from "react-hot-toast";
import AnimatedModal from "../../../../components/ui/AnimatedModal";
import { DialogActions, DialogClose } from "../../../../components/ui/Dialog";
import { Segments } from "../../../../components/ui/Segments";
import Select from "../../../../components/ui/Select";
import { paperColors } from "../../../../core/page-reader/look";
import { NOTE_SWATCHES } from "../../../../features/notes/noteColors";
import { useTranslation } from "../../../../i18n";
import type { DocumentRecord, LibraryRootInfo } from "../../../../types/LibraryTypes";
import { marksToPrint, paperToPrint, type BookPaper, type MarkedNote } from "./bookMarks";
import { MarkedPage } from "./MarkedPage";
import { useMarkBoxes, usePageDrawing, usePagePictures, type PreviewPage } from "./useBookPreview";
import type { CollectedCopy, CopyMark } from "./pdfBridgeProtocol";

const ORIGINAL = "original";
const OTHER = "other";
/** Beside PDF; the rest are one step away. */
const USUAL_FORMATS = ["epub", "azw3", "docx", "txt"];
const BOOK_EXTENSION = /\.(pdf|epub|mobi|azw3?|docx|fb2|cbz)$/i;

interface SaveCopyDialogProps {
  fileHash: string;
  fileName?: string;
  filePath?: string;
  /** The page being read, shown as it will be saved. */
  page: number;
  marked: MarkedNote[];
  paper: BookPaper;
  /** Something was drawn or written on the PDF. */
  edited: boolean;
  /** Marks saved over this book before. */
  marksLayer: string | null;
  /** The PDF with the pages on screen, for a book that is not one. */
  pagesFile?: (plain?: boolean) => Promise<string | null>;
  collect: (marks: CopyMark[], edits: boolean) => Promise<CollectedCopy>;
  previewPage: PreviewPage;
  onClose: () => void;
}

function Row({ label, off, children }: { label: string; off?: boolean; children: ReactNode }) {
  return (
    <div className={`space-y-1.5 transition-opacity ${off ? "pointer-events-none opacity-40" : ""}`} inert={off}>
      <span className="block text-xs text-foreground-muted">{label}</span>
      {children}
    </div>
  );
}

/** Something that goes in the file, or stays out of it. */
function Chip({ on, onToggle, disabled, dots, children }: { on: boolean; onToggle: (on: boolean) => void; disabled?: boolean; dots?: string[]; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={disabled}
      onClick={() => onToggle(!on)}
      className={`flex h-8 items-center gap-2 rounded-md border px-3 text-xs tabular-nums transition-colors disabled:cursor-default ${
        on ? "border-border-strong bg-surface-muted text-foreground" : "border-border text-foreground-subtle hover:text-foreground"
      }`}
    >
      {dots && dots.length > 0 && (
        <span className={`flex gap-1 ${on ? "" : "opacity-40"}`}>
          {dots.map((color) => <span key={color} className="h-2.5 w-2.5 rounded-full border border-border-strong" style={{ background: color }} />)}
        </span>
      )}
      <span className={on ? "" : "line-through"}>{children}</span>
    </button>
  );
}

const folderOf = (path: string) => path.replace(/[/\\][^/\\]*$/, "");
const lastPart = (path: string) => path.split(/[/\\]/).filter(Boolean).pop() ?? path;
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Saves the book as it is being read: a new file, or over the book itself. */
export default function SaveCopyDialog({
  fileHash, fileName, filePath, page, marked, paper, edited, marksLayer, pagesFile, collect, previewPage, onClose,
}: SaveCopyDialogProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const { data } = useQuery({
    queryKey: ["save-copy", fileHash],
    queryFn: async () => {
      const [documents, roots, recent, targets] = await Promise.all([
        window.api.getDocuments() as Promise<DocumentRecord[]>,
        window.api.getLibraryRoots() as Promise<LibraryRootInfo[]>,
        window.api.recentCopyFolders().catch(() => []),
        window.api.listConversionTargets(fileHash) as Promise<{ targets?: Array<{ format: string; supported?: boolean }> }>,
      ]);
      return { book: documents.find((item) => item.fileHash === fileHash) ?? null, roots, recent, targets: (targets.targets ?? []).filter(({ supported }) => supported !== false).map((target) => target.format) };
    },
    staleTime: 0,
  });
  const original = data?.book?.filePath ?? filePath ?? "";
  const extension = (/\.([a-z0-9]{1,5})$/i.exec(original)?.[1] ?? "").toLowerCase();
  const [name, setName] = useState((fileName ?? "").replace(BOOK_EXTENSION, ""));
  const [format, setFormat] = useState("pdf");
  const [folder, setFolder] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [withMarks, setWithMarks] = useState(true);
  const [withPaper, setWithPaper] = useState(true);
  const [withEdits, setWithEdits] = useState(true);
  const [wantsReplace, setWantsReplace] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (original) setFolder((current) => current || folderOf(original));
  }, [original]);

  const canReplace = extension === "pdf" && !pagesFile;
  const replace = wantsReplace && canReplace;
  const asPdf = replace || format === "pdf";
  // The book opens again from the new file: drawings left out would be lost.
  const keepsEdits = edited && (withEdits || replace);

  const { usual, others } = useMemo(() => {
    const targets = (data?.targets ?? []).filter((target) => target !== "pdf" && target !== extension);
    const first = USUAL_FORMATS.filter((target) => targets.includes(target)).slice(0, extension && extension !== "pdf" ? 2 : 3);
    return { usual: first, others: targets.filter((target) => !first.includes(target)) };
  }, [data?.targets, extension]);
  const inOthers = others.includes(format);

  const folders = useMemo(() => {
    const items = [
      ...(original ? [{ path: folderOf(original), label: lastPart(folderOf(original)), hint: t("pdf:save.ofBook") }] : []),
      ...(picked ? [{ path: picked, label: lastPart(picked), hint: "" }] : []),
      ...(data?.recent ?? []).map((path) => ({ path, label: lastPart(path), hint: t("pdf:save.recent") })),
      ...(data?.roots ?? []).map((root) => ({ path: root.path, label: root.type === "library" ? t("pdf:save.library") : root.label, hint: "" })),
    ];
    return items.filter((item, index) => items.findIndex(({ path }) => path === item.path) === index);
  }, [data, original, picked, t]);

  const chooseFolder = async () => {
    const chosen = await window.api.pickCopyFolder(folder || undefined);
    if (!chosen) return;
    setPicked(chosen);
    setFolder(chosen);
  };

  const plan = useMemo(() => paperToPrint(paper, withPaper, Boolean(pagesFile)), [pagesFile, paper, withPaper]);
  const drawPage = usePageDrawing({ plan, paper, pagesFile, previewPage, edits: keepsEdits });
  const shown = useMemo(() => [page], [page]);
  const picture = usePagePictures(shown, drawPage)[page];
  const { data: boxes } = useMarkBoxes(fileHash, marked, collect);
  const here = asPdf && withMarks ? boxes?.filter((mark) => mark.page === page) ?? [] : [];

  const write = async (): Promise<string> => {
    if (!asPdf && format !== ORIGINAL) {
      const result = await window.api.convertBook(fileHash, format as Parameters<typeof window.api.convertBook>[1], { outputDirectory: folder, outputFileName: name.trim() });
      if (!result.success) throw new Error(result.error ?? "");
      return result.outputPath;
    }
    const wanted = asPdf && withMarks ? marked : [];
    const needsEdits = asPdf && keepsEdits;
    const pages = asPdf && pagesFile ? await pagesFile(plan.plain) : null;
    if (asPdf && pagesFile && !pages) throw new Error("the pages are changing");
    const copy = wanted.length > 0 || needsEdits ? await collect(wanted.map(({ mark }) => mark), needsEdits) : null;
    if (needsEdits && !copy?.bytes) throw new Error(t("pdf:save.edits"));
    const result = await window.api.saveBookCopy({
      fileHash,
      filePath,
      format: asPdf ? "pdf" : "original",
      replace,
      name: name.trim(),
      folder,
      pagesFile: pages,
      edited: copy?.bytes ?? null,
      marks: marksToPrint(wanted, copy),
      marksLayer: replace ? crypto.randomUUID().slice(0, 8) : undefined,
      dropLayer: marksLayer ?? undefined,
      paper: plan.paper,
      bleach: plan.bleach,
      title: replace ? undefined : name.trim(),
      author: replace ? undefined : data?.book?.author ?? undefined,
    });
    if (result.success === false) throw new Error(result.error);
    return result.filePath;
  };

  const ready = replace || Boolean(name.trim() && folder);
  const save = async () => {
    if (saving || !ready) return;
    setSaving(true);
    try {
      const saved = await write();
      onClose();
      toast.success((item) => (
        <span className="flex w-64 max-w-full items-center gap-3">
          <span className="min-w-0 flex-1">
            {t(replace ? "pdf:save.replaced" : "pdf:save.saved")}
            <span className="block truncate text-xs opacity-70">{lastPart(saved)}</span>
          </span>
          <button
            type="button"
            className="flex-shrink-0 rounded-sm border border-border px-2 py-0.5 text-xs hover:bg-surface-muted"
            onClick={() => {
              toast.dismiss(item.id);
              void (asPdf || format === ORIGINAL ? window.api.showSavedCopy(saved) : window.api.showBookInFolder(saved));
            }}
          >
            {t("pdf:save.show")}
          </button>
        </span>
      ), { duration: 8000 });
    } catch (error) {
      toast.error(t("pdf:save.failed", { message: errorText(error) }));
      setSaving(false);
    }
  };

  const colors = [...new Set(marked.map(({ note }) => NOTE_SWATCHES[note.color]))];
  const suffix = asPdf ? "pdf" : format === ORIGINAL ? extension : format;
  return (
    <AnimatedModal
      open
      ariaLabelledBy={titleId}
      onBackdropClick={saving ? undefined : onClose}
      backdropClassName="p-4"
      className="max-h-full w-full max-w-4xl overflow-hidden rounded-sm border border-border bg-surface shadow-2xl"
    >
      <form
        className="flex h-[580px] max-h-[calc(100vh-2rem)]"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="hidden min-w-0 flex-1 flex-col items-center gap-4 border-r border-border bg-background p-6 md:flex">
          <div className="flex min-h-0 w-full flex-1 flex-col items-center justify-center">
            {picture ? (
              <MarkedPage
                picture={picture}
                page={page}
                marks={here}
                paper={asPdf ? plan.paper ?? null : null}
                className={`shadow-xl transition-opacity ${asPdf ? "" : "opacity-60"}`}
              />
            ) : picture === undefined && <Loader2 size={18} className="animate-spin text-foreground-muted" />}
          </div>
          {asPdf && (marked.length > 0 || paper.paper !== "white" || edited) && (
            <div className="flex flex-shrink-0 flex-wrap justify-center gap-2">
              {marked.length > 0 && <Chip on={withMarks} onToggle={setWithMarks} dots={colors}>{t("pdf:save.count", { count: marked.length })}</Chip>}
              {paper.paper !== "white" && <Chip on={withPaper} onToggle={setWithPaper} dots={[paperColors(paper.paper).paper]}>{t("pdf:save.paper")}</Chip>}
              {edited && <Chip on={keepsEdits} onToggle={setWithEdits} disabled={replace}>{t("pdf:save.drawings")}</Chip>}
            </div>
          )}
        </div>

        <div className="flex w-full flex-shrink-0 flex-col md:w-[360px]">
          <div className="flex items-center gap-3 border-b border-border px-4 py-3">
            <h2 id={titleId} className="min-w-0 truncate text-sm font-semibold text-foreground">{t("pdf:save.title")}</h2>
            <DialogClose onClose={onClose} disabled={saving} />
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-4 p-4">
            <Row label={t("pdf:save.name")} off={replace}>
              <span className="flex h-9 items-center rounded-md border border-border bg-background focus-within:border-border-strong">
                <input
                  autoFocus
                  value={replace ? lastPart(original).replace(BOOK_EXTENSION, "") : name}
                  maxLength={200}
                  aria-label={t("pdf:save.name")}
                  onFocus={(event) => event.currentTarget.select()}
                  onChange={(event) => setName(event.target.value)}
                  className="h-full min-w-0 flex-1 bg-transparent px-3 text-sm text-foreground outline-none"
                />
                <span className="flex-shrink-0 pr-3 text-xs text-foreground-subtle">.{suffix}</span>
              </span>
            </Row>
            <Row label={t("pdf:save.format")} off={replace}>
              <Segments
                value={inOthers ? OTHER : format}
                onChange={(value) => setFormat(value === OTHER ? others[0]! : value)}
                label={t("pdf:save.format")}
                items={[
                  { value: "pdf", label: "PDF" },
                  ...(extension && extension !== "pdf" ? [{ value: ORIGINAL, label: extension.toUpperCase() }] : []),
                  ...usual.map((target) => ({ value: target, label: target.toUpperCase() })),
                  ...(others.length > 0 ? [{ value: OTHER, label: t("pdf:save.more") }] : []),
                ]}
              />
              {inOthers && (
                <Select value={format} onChange={setFormat} items={others.map((target) => ({ value: target, label: target.toUpperCase() }))} ariaLabel={t("pdf:save.format")} className="w-full" />
              )}
            </Row>
            <div className="flex min-h-0 flex-1 flex-col">
              <Row label={t("pdf:save.folder")} off={replace}>
                <div role="radiogroup" aria-label={t("pdf:save.folder")} className="-mx-1 max-h-52 overflow-y-auto">
                  {folders.map(({ path, label, hint }) => (
                    <button
                      key={path}
                      type="button"
                      role="radio"
                      aria-checked={folder === path}
                      title={path}
                      onClick={() => setFolder(path)}
                      className={`flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-[13px] transition-colors ${
                        folder === path ? "bg-surface-muted text-foreground" : "text-foreground-muted hover:text-foreground"
                      }`}
                    >
                      <Folder size={15} className="flex-shrink-0" />
                      <span className="min-w-0 flex-1 truncate">{label}</span>
                      {hint && <span className="flex-shrink-0 text-[11px] text-foreground-subtle">{hint}</span>}
                      {folder === path && <Check size={14} className="flex-shrink-0 text-primary" />}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => void chooseFolder()}
                    className="flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-[13px] text-foreground-muted transition-colors hover:text-foreground"
                  >
                    <FolderSearch size={15} className="flex-shrink-0" />
                    {t("pdf:save.other")}
                  </button>
                </div>
              </Row>
            </div>
            {canReplace && (
              <label className="flex h-7 flex-shrink-0 cursor-pointer items-center gap-2 text-[13px] text-foreground">
                <input type="checkbox" checked={wantsReplace} onChange={(event) => setWantsReplace(event.target.checked)} className="h-4 w-4 accent-primary" />
                {t("pdf:save.replace")}
              </label>
            )}
          </div>
          <div className="flex justify-end gap-2 border-t border-border p-4">
            <DialogActions
              cancelLabel={t("common:actions.cancel")}
              confirmLabel={saving
                ? <Loader2 size={16} className="mx-3 animate-spin" aria-label={t("common:status.loading")} />
                : t(replace ? "pdf:save.replaceConfirm" : "common:actions.save")}
              onCancel={onClose}
              cancelDisabled={saving}
              confirmDisabled={saving || !ready}
            />
          </div>
        </div>
      </form>
    </AnimatedModal>
  );
}
