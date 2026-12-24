import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import toast from "react-hot-toast";
import AnimatedModal from "../../../../components/ui/AnimatedModal";
import { DialogActions } from "../../../../components/ui/Dialog";
import { NumberField } from "../../../../components/ui/NumberField";
import { Segments } from "../../../../components/ui/Segments";
import Select from "../../../../components/ui/Select";
import { parsePageRanges } from "../../../../core/pdf/page-ranges";
import { PRINT_SIZES, sheetsNeeded, type Duplex, type PagesPerSheet, type PrintSize } from "../../../../core/pdf/print";
import { useTranslation } from "../../../../i18n";
import { ToolbarButton } from "../browser/ToolbarButton";
import { marksToPrint, paperToPrint, type BookPaper, type MarkedNote } from "./bookMarks";
import type { CollectedCopy, CopyMark } from "./pdfBridgeProtocol";

const FILE = "";
const SETTINGS_KEY = "lyceum:print-settings";
const PREVIEW = { width: 380, height: 500 };

interface PrintSettings { printer: string | null; perSheet: PagesPerSheet; duplex: Duplex; paperSize: PrintSize; gray: boolean }
const USUAL: PrintSettings = { printer: null, perSheet: 1, duplex: "none", paperSize: "a4", gray: false };

function loadSettings(): PrintSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") as Partial<PrintSettings>;
    return {
      printer: typeof saved.printer === "string" ? saved.printer : null,
      perSheet: ([1, 2, 4] as const).find((value) => value === saved.perSheet) ?? USUAL.perSheet,
      duplex: (["none", "book", "notepad"] as const).find((value) => value === saved.duplex) ?? USUAL.duplex,
      paperSize: saved.paperSize && saved.paperSize in PRINT_SIZES ? saved.paperSize : USUAL.paperSize,
      gray: saved.gray === true,
    };
  } catch {
    return USUAL;
  }
}

interface PrintDialogProps {
  fileHash: string;
  filePath?: string;
  title: string;
  page: number;
  totalPages: number;
  /** Pages of the chapter being read. */
  chapter: { from: number; to: number } | null;
  marked: MarkedNote[];
  paper: BookPaper;
  edited: boolean;
  /** The PDF with the pages on screen, for a book that is not one. */
  pagesFile?: (plain?: boolean) => Promise<string | null>;
  collect: (marks: CopyMark[], edits: boolean) => Promise<CollectedCopy>;
  /** A picture of a page; null when it cannot be drawn. */
  previewPage: (page: number, plain: boolean) => Promise<string | null>;
  onClose: () => void;
}

type Range = "all" | "page" | "chapter" | "pages";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <span className="block text-xs text-foreground-muted">{label}</span>
      {children}
    </div>
  );
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="flex h-7 cursor-pointer items-center gap-2 text-[13px] text-foreground">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} className="h-4 w-4 accent-primary" />
      {label}
    </label>
  );
}

const oneAfterAnother = (from: number, to: number) => Array.from({ length: Math.max(0, to - from + 1) }, (_, index) => from + index);

/** Pictures of the pages asked for, drawn one at a time. */
function usePagePictures(pages: number[], draw: (page: number) => Promise<string | null>) {
  const [pictures, setPictures] = useState<Record<number, string | null>>({});
  const drawer = useRef(draw);
  const known = useRef(pictures);
  known.current = pictures;
  const wanted = pages.join(",");
  useEffect(() => {
    let current = true;
    if (drawer.current !== draw) {
      drawer.current = draw;
      known.current = {};
      setPictures({});
    }
    void (async () => {
      for (const page of wanted.split(",").filter(Boolean).map(Number)) {
        if (!current) return;
        if (known.current[page]) continue;
        const picture = await draw(page);
        if (current) setPictures((before) => ({ ...before, [page]: picture }));
      }
    })();
    return () => { current = false; };
  }, [draw, wanted]);
  return pictures;
}

/** Prints the book as it is being read, or keeps the sheets in a PDF. */
export default function PrintDialog({
  fileHash, filePath, title, page, totalPages, chapter, marked, paper, edited, pagesFile, collect, previewPage, onClose,
}: PrintDialogProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const [settings, setSettings] = useState(loadSettings);
  const set = (change: Partial<PrintSettings>) => setSettings((current) => ({ ...current, ...change }));
  const { perSheet, duplex, paperSize, gray } = settings;
  const [range, setRange] = useState<Range>("all");
  const [typed, setTyped] = useState(String(page));
  const [copies, setCopies] = useState(1);
  const [withMarks, setWithMarks] = useState(true);
  const [withNotes, setWithNotes] = useState(false);
  const [withPaper, setWithPaper] = useState(false);
  const [side, setSide] = useState(0);
  const [printing, setPrinting] = useState(false);

  const { data: printers } = useQuery({ queryKey: ["printers"], queryFn: () => window.api.listPrinters(), staleTime: 0 });
  const printer = settings.printer !== null && (settings.printer === FILE || printers?.some(({ name }) => name === settings.printer))
    ? settings.printer
    : (printers?.find(({ isDefault }) => isDefault) ?? printers?.[0])?.name ?? FILE;

  const pages = useMemo<number[] | null>(() => {
    if (range === "page") return [page];
    if (range === "chapter" && chapter) return oneAfterAnother(chapter.from, chapter.to);
    if (range !== "pages") return oneAfterAnother(1, totalPages);
    try {
      return parsePageRanges(typed, totalPages).map((index) => index + 1);
    } catch {
      return null;
    }
  }, [chapter, page, range, totalPages, typed]);

  const sides = Math.ceil((pages?.length ?? 0) / perSheet);
  const sheets = pages ? sheetsNeeded(pages.length, perSheet, duplex) : 0;
  const at = Math.min(side, Math.max(0, sides - 1));
  const together = pages?.slice(at * perSheet, (at + 1) * perSheet) ?? [];
  const plan = useMemo(() => paperToPrint(paper, withPaper, Boolean(pagesFile)), [pagesFile, paper, withPaper]);
  // On screen the pages have the paper of the look; on the sheet, what was asked for.
  const elsewhere = plan.plain && paper.paper !== "white" ? pagesFile : undefined;
  const drawPage = useCallback(async (number: number) => {
    const file = await elsewhere?.(true).catch(() => null);
    return file ? window.api.previewPrintPage(file, number) : previewPage(number, plan.plain);
  }, [elsewhere, plan.plain, previewPage]);
  const pictures = usePagePictures(together, drawPage);

  // The boxes of the marks, found once in the text of the pages.
  const { data: boxes } = useQuery({
    queryKey: ["print-marks", fileHash, marked.map(({ note, mark }) => `${note.id}:${mark.page}`).join()],
    queryFn: async () => marksToPrint(marked, await collect(marked.map(({ mark }) => mark), false)),
    enabled: marked.length > 0,
    staleTime: 0,
  });
  const hasNotes = useMemo(() => boxes?.some(({ note }) => note) ?? false, [boxes]);

  const wide = perSheet === 2;
  const [short, long] = PRINT_SIZES[paperSize];
  const [paperWidth, paperHeight] = wide ? [long, short] : [short, long];
  const zoom = Math.min(PREVIEW.width / paperWidth, PREVIEW.height / paperHeight);

  const print = async () => {
    if (printing || !pages?.length) return;
    setPrinting(true);
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...settings, printer }));
    } catch {
      // For the next time only.
    }
    try {
      const file = pagesFile ? await pagesFile(plan.plain) : null;
      if (pagesFile && !file) throw new Error("the pages are changing");
      const wanted = withMarks || withNotes ? marked : [];
      const copy = wanted.length > 0 || edited ? await collect(wanted.map(({ mark }) => mark), edited) : null;
      if (edited && !copy?.bytes) throw new Error(t("pdf:save.edits"));
      const marks = marksToPrint(wanted, copy);
      const result = await window.api.printBook({
        fileHash,
        filePath,
        pagesFile: file,
        edited: copy?.bytes ?? null,
        marks: withMarks ? marks.map((mark) => ({ ...mark, note: undefined })) : [],
        paper: plan.paper,
        printer: printer === FILE ? null : printer,
        pages,
        perSheet,
        duplex,
        paperSize,
        copies,
        gray,
        notes: withNotes ? marks.flatMap(({ page: number, color, note }) => (note ? [{ page: number, color, text: note }] : [])) : [],
        title,
      });
      if (result.success === false) {
        setPrinting(false);
        if (!result.canceled) toast.error(t("pdf:print.failed", { message: result.error }));
        return;
      }
      onClose();
      toast.success(t(result.filePath ? "pdf:print.saved" : "pdf:print.sent"));
    } catch (error) {
      setPrinting(false);
      toast.error(t("pdf:print.failed", { message: error instanceof Error ? error.message : String(error) }));
    }
  };

  return (
    <AnimatedModal
      open
      ariaLabelledBy={titleId}
      onBackdropClick={printing ? undefined : onClose}
      backdropClassName="p-4"
      className="max-h-full w-full max-w-4xl overflow-hidden rounded-sm border border-border bg-surface shadow-2xl"
    >
      <form
        className="flex h-[640px] max-h-[calc(100vh-2rem)]"
        onSubmit={(event) => {
          event.preventDefault();
          void print();
        }}
      >
        <div className="hidden min-w-0 flex-1 flex-col items-center border-r border-border bg-background md:flex">
          <div className="flex min-h-0 w-full flex-1 items-center justify-center overflow-hidden p-6">
            <div
              className="grid flex-shrink-0 overflow-hidden bg-white shadow-xl"
              style={{
                width: paperWidth * zoom,
                height: paperHeight * zoom,
                padding: 20 * zoom,
                gap: 14 * zoom,
                gridTemplateColumns: `repeat(${perSheet === 1 ? 1 : 2}, minmax(0, 1fr))`,
                gridTemplateRows: `repeat(${perSheet === 4 ? 2 : 1}, minmax(0, 1fr))`,
                filter: gray ? "grayscale(1)" : undefined,
              }}
            >
              {together.map((number, index) => {
                const here = boxes?.filter((mark) => mark.page === number) ?? [];
                const written = withNotes ? here.filter(({ note }) => note) : [];
                return (
                  <div key={`${number}-${index}`} className={`flex min-h-0 min-w-0 flex-col items-center ${written.length > 0 ? "" : "justify-center"}`}>
                    {pictures[number] ? (
                      <span className="relative flex min-h-0 max-w-full">
                        <img src={pictures[number]!} alt={t("pdf:bookEdge.previewPage", { page: number })} className="block min-h-0 max-w-full object-contain" />
                        {withMarks && here.flatMap((mark, place) => mark.rects.map((rect, part) => (
                          <span
                            key={`${place}-${part}`}
                            className="absolute"
                            style={{ left: `${rect.left * 100}%`, top: `${rect.top * 100}%`, width: `${rect.width * 100}%`, height: `${rect.height * 100}%`, background: mark.color, opacity: 0.4 }}
                          />
                        )))}
                        {plan.paper && !plan.paper.dark && (
                          <span className="absolute inset-0 mix-blend-multiply" style={{ background: plan.paper.color }} />
                        )}
                      </span>
                    ) : pictures[number] === undefined && <Loader2 size={18} className="animate-spin" color="#8a8a8a" />}
                    {written.length > 0 && (
                      <div className="mt-1 max-h-[30%] w-full flex-shrink-0 overflow-hidden text-[6px] leading-[1.4]" style={{ color: "#444444" }}>
                        {written.map(({ color, note }, place) => (
                          <p key={place} className="flex gap-1">
                            <span className="mt-[2px] h-1 w-1 flex-shrink-0" style={{ background: color }} />
                            {note}
                          </p>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
          <div className="flex h-11 flex-shrink-0 items-center gap-2 text-xs tabular-nums text-foreground-muted">
            <ToolbarButton label={t("pdf:print.previous")} disabled={at === 0} onClick={() => setSide(at - 1)}><ChevronLeft size={16} /></ToolbarButton>
            <span className="min-w-28 text-center" aria-live="polite">
              {t("pdf:print.sheet", { sheet: duplex === "none" ? Math.min(at + 1, sheets) : Math.floor(at / 2) + 1, total: sheets })}
              {duplex !== "none" && at % 2 === 1 ? ` · ${t("pdf:print.back")}` : ""}
            </span>
            <ToolbarButton label={t("pdf:print.next")} disabled={at >= sides - 1} onClick={() => setSide(at + 1)}><ChevronRight size={16} /></ToolbarButton>
          </div>
        </div>

        <div className="flex w-full flex-shrink-0 flex-col md:w-[340px]">
          <h2 id={titleId} className="border-b border-border px-4 py-3 text-sm font-semibold text-foreground">{t("pdf:print.title")}</h2>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
            <Row label={t("pdf:print.printer")}>
              <Select
                value={printer}
                onChange={(value) => set({ printer: value })}
                ariaLabel={t("pdf:print.printer")}
                className="w-full"
                items={[...(printers ?? []).map(({ name, label }) => ({ value: name, label })), { value: FILE, label: t("pdf:print.file") }]}
              />
            </Row>
            <Row label={t("pdf:print.pages")}>
              <Segments<Range>
                value={range}
                onChange={(value) => { setRange(value); setSide(0); }}
                label={t("pdf:print.pages")}
                items={[
                  { value: "all", label: t("pdf:print.all") },
                  { value: "page", label: t("pdf:print.this") },
                  { value: "chapter", label: t("pdf:print.chapter"), disabled: !chapter },
                  { value: "pages", label: t("pdf:print.choose") },
                ]}
              />
              {range === "pages" && (
                <input
                  autoFocus
                  value={typed}
                  aria-label={t("pdf:print.pages")}
                  aria-invalid={!pages}
                  placeholder="1-5, 8"
                  onFocus={(event) => event.currentTarget.select()}
                  onChange={(event) => { setTyped(event.target.value); setSide(0); }}
                  className={`h-8 w-full rounded-md border bg-background px-2.5 text-xs tabular-nums text-foreground outline-none ${pages ? "border-border focus:border-border-strong" : "border-destructive"}`}
                />
              )}
            </Row>
            <Row label={t("pdf:print.perSheet")}>
              <Segments<PagesPerSheet>
                value={perSheet}
                onChange={(value) => { set({ perSheet: value }); setSide(0); }}
                label={t("pdf:print.perSheet")}
                items={([1, 2, 4] as const).map((value) => ({ value, label: value }))}
              />
            </Row>
            <Row label={t("pdf:print.duplex")}>
              <Segments<Duplex>
                value={duplex}
                onChange={(value) => { set({ duplex: value }); setSide(0); }}
                label={t("pdf:print.duplex")}
                items={[
                  { value: "none", label: t("pdf:print.oneSide") },
                  { value: "book", label: t("pdf:print.asBook"), title: t("pdf:print.asBookHint") },
                  { value: "notepad", label: t("pdf:print.asNotepad"), title: t("pdf:print.asNotepadHint") },
                ]}
              />
            </Row>
            <div className="grid grid-cols-2 gap-3">
              <Row label={t("pdf:print.size")}>
                <Select
                  value={paperSize}
                  onChange={(value) => set({ paperSize: value as PrintSize })}
                  ariaLabel={t("pdf:print.size")}
                  className="w-full !min-w-0"
                  items={[{ value: "a4", label: "A4" }, { value: "letter", label: t("pdf:print.letter") }, { value: "a5", label: "A5" }]}
                />
              </Row>
              <Row label={t("pdf:print.copies")}>
                <NumberField label={t("pdf:print.copies")} value={copies} min={1} max={99} onChange={setCopies} disabled={printer === FILE} />
              </Row>
            </div>
            <div>
              {marked.length > 0 && <Check label={t("pdf:save.marks")} checked={withMarks} onChange={setWithMarks} />}
              {hasNotes && <Check label={t("pdf:print.notes")} checked={withNotes} onChange={setWithNotes} />}
              {paper.paper !== "white" && <Check label={t("pdf:save.look")} checked={withPaper} onChange={setWithPaper} />}
              <Check label={t("pdf:print.gray")} checked={gray} onChange={(value) => set({ gray: value })} />
            </div>
          </div>
          <div className="flex justify-end gap-2 border-t border-border p-4">
            <DialogActions
              cancelLabel={t("common:actions.cancel")}
              confirmLabel={printing
                ? <Loader2 size={16} className="mx-3 animate-spin" aria-label={t("common:status.loading")} />
                : t(printer === FILE ? "pdf:print.save" : "pdf:print.confirm", { count: sheets * (printer === FILE ? 1 : copies) })}
              onCancel={onClose}
              cancelDisabled={printing}
              confirmDisabled={printing || !pages?.length}
            />
          </div>
        </div>
      </form>
    </AnimatedModal>
  );
}
