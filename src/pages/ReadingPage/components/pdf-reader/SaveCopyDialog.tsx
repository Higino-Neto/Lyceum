import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import toast from "react-hot-toast";
import Dialog, { DialogActions } from "../../../../components/ui/Dialog";
import Select from "../../../../components/ui/Select";
import { isHighlightOnly, type Note } from "../../../../core/notes";
import { paperColors, isLightPaper, type PagePaper } from "../../../../core/page-reader/look";
import { NOTE_SWATCHES } from "../../../../features/notes/noteColors";
import { useTranslation } from "../../../../i18n";
import type { DocumentRecord, LibraryRootInfo } from "../../../../types/LibraryTypes";
import type { CollectedCopy, CopyMark } from "./pdfBridgeProtocol";

const OTHER_FOLDER = "__other__";
const ORIGINAL = "original";

/** A note with the passage it marks, in the pages on screen. */
export interface MarkedNote { note: Note; mark: CopyMark }

interface SaveCopyDialogProps {
  fileHash: string;
  fileName?: string;
  filePath?: string;
  marked: MarkedNote[];
  /** Colour laid over a PDF; white for none. */
  paper: PagePaper;
  /** Something was drawn or written on the PDF. */
  edited: boolean;
  /** The PDF with the pages on screen, for a book that is not one. */
  pagesFile?: () => Promise<string | null>;
  collect: (marks: CopyMark[], edits: boolean) => Promise<CollectedCopy>;
  onClose: () => void;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-20 flex-shrink-0 text-[13px] text-foreground-muted">{label}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

function Check({ label, checked, onChange, after }: { label: string; checked: boolean; onChange: (checked: boolean) => void; after?: ReactNode }) {
  return (
    <label className="flex h-7 cursor-pointer items-center gap-2 text-[13px] text-foreground">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} className="h-4 w-4 accent-primary" />
      {label}
      {after}
    </label>
  );
}

const folderOf = (path: string) => path.replace(/[/\\][^/\\]*$/, "");
const lastPart = (path: string) => path.split(/[/\\]/).filter(Boolean).pop() ?? path;
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Saves the book as it is being read. The original is never written over. */
export default function SaveCopyDialog({ fileHash, fileName, filePath, marked, paper, edited, pagesFile, collect, onClose }: SaveCopyDialogProps) {
  const { t } = useTranslation();
  const { data } = useQuery({
    queryKey: ["save-copy", fileHash],
    queryFn: async () => {
      const [documents, roots, folders, targets] = await Promise.all([
        window.api.getDocuments() as Promise<DocumentRecord[]>,
        window.api.getLibraryRoots() as Promise<LibraryRootInfo[]>,
        window.api.getAllFolders() as Promise<string[]>,
        window.api.listConversionTargets(fileHash) as Promise<{ targets?: Array<{ format: string; supported?: boolean }> }>,
      ]);
      return { book: documents.find((item) => item.fileHash === fileHash) ?? null, roots, folders, targets: (targets.targets ?? []).filter(({ supported }) => supported !== false).map((target) => target.format) };
    },
    staleTime: 0,
  });
  const original = data?.book?.filePath ?? filePath ?? "";
  const extension = (/\.([a-z0-9]{1,5})$/i.exec(original)?.[1] ?? "").toUpperCase();
  const [name, setName] = useState((fileName ?? "").replace(/\.(pdf|epub|mobi|azw3?|docx|fb2|cbz)$/i, ""));
  const [format, setFormat] = useState("pdf");
  const [folder, setFolder] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [withMarks, setWithMarks] = useState(true);
  const [withPaper, setWithPaper] = useState(true);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (original) setFolder((current) => current || folderOf(original));
  }, [original]);

  const formats = useMemo(() => [
    { value: "pdf", label: "PDF", description: t("pdf:save.asShown") },
    { value: ORIGINAL, label: extension || "–", description: t("pdf:save.original") },
    ...(data?.targets ?? []).filter((target) => target !== "pdf").map((target) => ({ value: target, label: target.toUpperCase() })),
  ], [data?.targets, extension, t]);

  const folders = useMemo(() => {
    const beside = folderOf(original);
    const library = data?.roots.find((root) => root.type === "library");
    const separator = original.includes("\\") ? "\\" : "/";
    const items = [
      ...(original ? [{ value: beside, label: t("pdf:save.beside"), meta: lastPart(beside) }] : []),
      ...(picked ? [{ value: picked, label: lastPart(picked) }] : []),
      ...(data?.roots ?? []).map((root) => ({ value: root.path, label: root.type === "library" ? t("pdf:save.library") : root.label })),
      ...(library ? (data?.folders ?? []).map((path) => ({
        value: `${library.path}${separator}${path}`,
        label: `${t("pdf:save.library")} / ${path.split(/[/\\]/).join(" / ")}`,
      })) : []),
      { value: OTHER_FOLDER, label: t("pdf:save.other") },
    ];
    return items.filter((item, index) => items.findIndex(({ value }) => value === item.value) === index);
  }, [data, original, picked, t]);

  const chooseFolder = async (value: string) => {
    if (value !== OTHER_FOLDER) {
      setFolder(value);
      return;
    }
    const chosen = await window.api.pickCopyFolder(folder || undefined);
    if (!chosen) return;
    setPicked(chosen);
    setFolder(chosen);
  };

  const write = async (): Promise<string> => {
    if (format !== "pdf" && format !== ORIGINAL) {
      const result = await window.api.convertBook(fileHash, format as Parameters<typeof window.api.convertBook>[1], { outputDirectory: folder, outputFileName: name.trim() });
      if (!result.success) throw new Error(result.error ?? "");
      return result.outputPath;
    }
    const wanted = format === "pdf" && withMarks ? marked : [];
    const needsEdits = format === "pdf" && edited;
    const pages = format === "pdf" && pagesFile ? await pagesFile() : null;
    if (format === "pdf" && pagesFile && !pages) throw new Error("the pages are changing");
    const copy = wanted.length > 0 || needsEdits ? await collect(wanted.map(({ mark }) => mark), needsEdits) : null;
    if (needsEdits && !copy?.bytes) throw new Error(t("pdf:save.edits"));
    const color = paperColors(paper).paper;
    const result = await window.api.saveBookCopy({
      fileHash,
      filePath,
      format: format === "pdf" ? "pdf" : "original",
      name: name.trim(),
      folder,
      pagesFile: pages,
      edited: copy?.bytes ?? null,
      // One highlight for each page a passage goes through.
      marks: wanted.flatMap(({ note }, index) => {
        const rects = copy?.marks[index] ?? [];
        return [...new Set(rects.map((rect) => rect.page))].map((page, part) => ({
          page,
          color: NOTE_SWATCHES[note.color],
          rects: rects.filter((rect) => rect.page === page).map(({ left, top, width, height }) => ({ left, top, width, height })),
          note: part === 0 && !isHighlightOnly(note) ? [note.title, note.body].filter(Boolean).join("\n\n") : undefined,
        }));
      }),
      paper: withPaper && !pagesFile && paper !== "white" ? { color, dark: !isLightPaper(color) } : null,
      title: name.trim(),
      author: data?.book?.author ?? undefined,
    });
    if (result.success === false) throw new Error(result.error);
    return result.filePath;
  };

  const save = async () => {
    if (saving || !name.trim() || !folder) return;
    setSaving(true);
    try {
      const saved = await write();
      onClose();
      toast.success((item) => (
        <span className="flex items-center gap-3">
          <span className="min-w-0">
            {t("pdf:save.saved")}
            <span className="block max-w-64 truncate text-xs opacity-70">{lastPart(saved)}</span>
          </span>
          <button
            type="button"
            className="flex-shrink-0 rounded-sm border border-border px-2 py-0.5 text-xs hover:bg-surface-muted"
            onClick={() => {
              toast.dismiss(item.id);
              void (format === "pdf" || format === ORIGINAL ? window.api.showSavedCopy(saved) : window.api.showBookInFolder(saved));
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

  const colors = [...new Set(marked.map(({ note }) => note.color))];
  return (
    <Dialog
      open
      title={t("pdf:save.title")}
      onClose={saving ? undefined : onClose}
      onSubmit={() => void save()}
      footer={(
        <DialogActions
          cancelLabel={t("common:actions.cancel")}
          confirmLabel={saving ? <Loader2 size={16} className="mx-3 animate-spin" aria-label={t("common:status.loading")} /> : t("common:actions.save")}
          onCancel={onClose}
          cancelDisabled={saving}
          confirmDisabled={saving || !name.trim() || !folder}
        />
      )}
    >
      <Field label={t("pdf:save.name")}>
        <input
          autoFocus
          value={name}
          maxLength={200}
          aria-label={t("pdf:save.name")}
          onChange={(event) => setName(event.target.value)}
          className="h-9 w-full rounded-sm border border-border bg-background px-3 text-sm text-foreground"
        />
      </Field>
      <Field label={t("pdf:save.format")}>
        <Select value={format} onChange={setFormat} items={formats} ariaLabel={t("pdf:save.format")} className="w-full" />
      </Field>
      <Field label={t("pdf:save.folder")}>
        <Select value={folder} onChange={(value) => void chooseFolder(value)} items={folders} ariaLabel={t("pdf:save.folder")} className="w-full" />
      </Field>
      {format === "pdf" && (marked.length > 0 || (!pagesFile && paper !== "white")) && (
        <div className="pl-[92px]">
          {marked.length > 0 && (
            <Check
              label={t("pdf:save.marks")}
              checked={withMarks}
              onChange={setWithMarks}
              after={(
                <span className="flex items-center gap-1 text-xs tabular-nums text-foreground-subtle">
                  {colors.map((color) => <span key={color} className="h-2 w-2 rounded-full" style={{ background: NOTE_SWATCHES[color] }} />)}
                  {marked.length}
                </span>
              )}
            />
          )}
          {!pagesFile && paper !== "white" && (
            <Check
              label={t("pdf:save.look")}
              checked={withPaper}
              onChange={setWithPaper}
              after={<span className="h-3.5 w-3.5 rounded-full border border-border-strong" style={{ background: paperColors(paper).paper }} />}
            />
          )}
        </div>
      )}
    </Dialog>
  );
}
