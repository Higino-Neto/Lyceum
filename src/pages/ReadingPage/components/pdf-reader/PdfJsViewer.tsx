import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { SessionPdfData } from "../../../../types/ReadingTypes";
import useReadingStatePersistence from "../../hooks/useReadingStatePersistence";
import useSessionTracker from "../../hooks/useSessionTracker";
import { createPdfJsViewerUrl } from "./pdfRenderer";
import { useChapterTracker, type ChapterTrackerChannelOptions } from "./chapters/useChapterTracker";
import ChapterSidebar from "./chapters/ChapterSidebar";
import {
  CMD_COLLECT_COPY,
  CMD_FLASH_NOTE,
  CMD_FORGET_EDITS,
  EVT_COPY_COLLECTED,
  CMD_SET_NOTE_CONTEXT,
  EVT_NOTE_ACTIVATE,
  EVT_NOTE_DISMISS,
  EVT_POINTER_INSIDE,
  EVT_PAGE_PREVIEW,
  CMD_PREVIEW_PAGE,
  CMD_SET_ACTIVE_NOTE,
  EVT_NOTE_SELECTION,
  CMD_NAVIGATE,
  CMD_RESTORE,
  CMD_SET_HIGHLIGHTS,
  CMD_SET_STRINGS,
  CMD_SET_BORDERLESS,
  CMD_SET_THEME,
  EVT_DOCUMENT_FAILED,
  EVT_DOCUMENT_READY,
  EVT_RESTORE_COMPLETE,
  EVT_STATE_CHANGED,
  EVT_TOGGLE_CHAPTERS,
  EVT_EXPORT_PAGES,
  EVT_OPEN_LINK,
  EVT_REQUEST_EXERCISE_PAGES,
  parsePdfViewerMessage,
  postToPdfViewer,
  type CollectedCopy,
  type CopyMark,
  type PdfNoteContext,
  type PdfNoteHighlight,
  type PdfViewerEvent,
  type PdfViewState,
} from "./pdfBridgeProtocol";
import { NOTE_COLORS, noteDisplayTitle, isHighlightOnly, pdfPosition, type Note, type NoteSourceInput } from "../../../../core/notes";
import { highlightFill, NOTE_SWATCHES } from "../../../../features/notes/noteColors";
import { registerReaderBar } from "../../../../features/reader-tabs/readerChrome";
import { useNotebookControls } from "../../../../features/notes/useNotebookControls";
import { useReaderNotes, type SelectionDraft } from "../../../../features/notes/ui/useReaderNotes";
import type { RevealRequest } from "../../../../features/notes/notebookSession";
import { chapterPages, chapterTitleForPage } from "./chapters/chapterForPage";
import { useAppSettings } from "../../../../contexts/AppSettingsContext";
import {
  SEMANTIC_TOKEN_NAMES,
  resolveThemeTokens,
} from "../../../../theme/tokens";

import { CMD_SET_BOOK_LANDMARKS, type BookLandmark } from "../../../../core/pdf-reader-core/contract";
import { translate, useTranslation } from "../../../../i18n";
import { loadLearningSettings } from "../../../../features/language-learning/settings";
import { isGoogleTranslationAvailable } from "../../../../features/language-learning/useGoogleTranslation";
import { TranslatePopover } from "../../../../features/language-learning/ui/TranslatePopover";
import type { ViewportRect } from "../../../../features/notes/ui/floatingPosition";
import OpenBookEditor from "./OpenBookEditor";
import { pointerOverPages } from "../../../../features/reader-tabs/usePeek";
import { loadMarksLayer } from "../../../../features/reader-tabs/bookIdentity";
import SaveCopyDialog from "./SaveCopyDialog";
import PrintDialog from "./PrintDialog";
import type { BookPaper, MarkedNote } from "./bookMarks";
import { usePagePicking } from "./usePagePicking";
import { EditBar } from "./bar/EditBar";
import { ReaderBar } from "./bar/ReaderBar";
import { useBarVisibility } from "./bar/useBarVisibility";
import { useReaderBar } from "./bar/useReaderBar";
import LookPanel, { type TextLook } from "../book-pages/LookPanel";
import { isLightPaper, paperColors } from "../../../../core/page-reader/look";
import { usePdfPaper } from "../book-pages/usePdfPaper";
import type { BookPagesMode } from "../book-pages/useBookPages";
import { loadBorderless, saveBorderless } from "../book-pages/pageReaderStorage";
import { usePassages } from "../book-pages/usePassages";
import { useLater } from "../../../../hooks/useLater";
import { LiveLookupCard, type LiveSelection } from "../browser/live/LiveLookupCard";
import { markPerf } from "../../../../lib/perfMarks";

interface PdfJsViewerProps {
  fileHash: string;
  fileName?: string;
  filePath?: string;
  hasSessionStarted: boolean;
  hasSessionFinished: boolean;
  onTotalBookPages: (totalBookPages: number) => void;
  onReadingInfo: (data: SessionPdfData) => void;
  showChapters?: boolean;
  onToggleChapters?: () => void;
  onCloseChapters?: () => void;
  /** Reader focus mode: hide the reader bar and side panels. */
  chromeless?: boolean;
  /**
   * The pages come from a book that is not a PDF and change with its look:
   * progress is kept in pages of the printed book and notes in the text itself.
   */
  pages?: BookPagesMode;
  /** How the text of those pages is set. */
  text?: TextLook;
}

const SAVE_NOW_INTERVAL_MS = 15000;
/** For the marks of a long book, or a big PDF with drawings. */
const COPY_LIMIT_MS = 120_000;
const PREVIEW_LIMIT_MS = 15_000;
/** Most books take less than this to change their look. */
const BUSY_DELAY_MS = 250;
/** Apart from those of the page field. */
const PRINT_PREVIEW_IDS = 1_000_000;

/** Books whose drawings are in the file now. */
const savedOver = new Set<string>();

function toReadingState(state: PdfViewState) {
  return {
    currentPage: state.page,
    currentZoom: state.currentScale,
    currentScroll: state.scrollTop,
  };
}

export default function PdfJsViewer({
  fileHash,
  fileName,
  filePath,
  hasSessionStarted,
  hasSessionFinished,
  onTotalBookPages,
  onReadingInfo,
  showChapters = false,
  onToggleChapters,
  onCloseChapters,
  chromeless = false,
  pages,
  text,
}: PdfJsViewerProps) {
  const { t, i18n } = useTranslation();
  const { effectiveTheme, effectiveSelectionAnimation, settings } = useAppSettings();
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const lastStateRef = useRef<PdfViewState | null>(null);
  const devRestoreStateRef = useRef<PdfViewState | null>(null);
  const restoreStartedRef = useRef(false);
  const restoreCompletedRef = useRef(false);
  const restoreGenRef = useRef(0);
  const viewerSubscribersRef = useRef(new Set<(data: PdfViewerEvent) => void>());
  const [currentPage, setCurrentPage] = useState(1);
  const pendingRevealRef = useRef<RevealRequest | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [documentReady, setDocumentReady] = useState(false);
  const [viewerRevision, setViewerRevision] = useState(0);
  const { loadState, saveNow, scheduleSave } = useReadingStatePersistence(fileHash);
  const learningSettings = useMemo(() => loadLearningSettings(i18n.language.split("-")[0] || "en"), [i18n.language]);
  const googleTranslateOn = learningSettings.googleTranslate && isGoogleTranslationAvailable();
  const [translateRequest, setTranslateRequest] = useState<{ text: string; rect: ViewportRect } | null>(null);
  const [lookup, setLookup] = useState<{ selection: LiveSelection; rect: ViewportRect } | null>(null);
  const closeLookup = useCallback(() => setLookup(null), []);
  const closeTranslate = useCallback(() => setTranslateRequest(null), []);

  // The viewer is loaded once; later looks are swapped inside it.
  const [currentPagesUrl] = useState(() => pages?.currentUrl);
  const viewerUrls = useMemo(
    () => createPdfJsViewerUrl({ fileHash, fileName, language: i18n.language, sourceUrl: currentPagesUrl?.() }),
    // A viewer started again (viewerRevision) loads the pages of now.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [currentPagesUrl, fileHash, fileName, i18n.language, viewerRevision],
  );

  const settable = Boolean(pages);
  const sourceUrl = viewerUrls?.sourceUrl ?? "";

  const postToViewer = useCallback((type: string, payload: Record<string, unknown> = {}) => {
    postToPdfViewer(iframeRef.current?.contentWindow, type, payload);
  }, []);

  const viewerTheme = useMemo(() => {
    const tokens = resolveThemeTokens(effectiveTheme, settings.accentColor);
    return {
      theme: effectiveTheme,
      colors: Object.fromEntries(
        SEMANTIC_TOKEN_NAMES.map((name) => [name, tokens[name]]),
      ),
      selectionMotion: effectiveSelectionAnimation,
    };
  }, [effectiveSelectionAnimation, effectiveTheme, settings.accentColor]);

  const bookEdgeStrings = useMemo(() => ({
    edgeAriaLabel: t("pdf:bookEdge.edgeAriaLabel"),
    edgeTitle: t("pdf:bookEdge.edgeTitle"),
    dialogTitle: t("pdf:bookEdge.dialogTitle"),
    closeLabel: t("pdf:bookEdge.closeLabel"),
    gridAriaLabel: t("pdf:bookEdge.gridAriaLabel"),
    closeLookAriaLabel: t("pdf:bookEdge.closeLookAriaLabel"),
    bookmarkAdd: t("pdf:bookEdge.bookmarkAdd"),
    bookmarkRemove: t("pdf:bookEdge.bookmarkRemove"),
    openPage: t("pdf:bookEdge.openPage"),
    previous: t("pdf:bookEdge.previous"),
    next: t("pdf:bookEdge.next"),
    help: t("pdf:bookEdge.help"),
    contextFallback: t("pdf:bookEdge.contextFallback"),
    contextPage: t("pdf:bookEdge.contextPage", { page: "{{page}}" }),
    range: t("pdf:bookEdge.range", { from: "{{from}}", to: "{{to}}", total: "{{total}}", selected: "{{selected}}" }),
    selection: t("pdf:bookEdge.selection"),
    inspectPage: t("pdf:bookEdge.inspectPage", { page: "{{page}}" }),
    marked: t("pdf:bookEdge.marked"),
    loading: t("pdf:bookEdge.loading"),
    loadError: t("pdf:bookEdge.loadError"),
    previewPage: t("pdf:bookEdge.previewPage", { page: "{{page}}" }),
    bookmarkSavedSession: t("pdf:bookEdge.bookmarkSavedSession"),
    landmarkNote: t("pdf:bookEdge.landmarkNote", { page: "{{page}}" }),
    landmarkHighlight: t("pdf:bookEdge.landmarkHighlight", { page: "{{page}}" }),
    bookmarkTitle: t("pdf:bookEdge.bookmarkTitle", { page: "{{page}}" }),
    pickHint: t("pdf:bookEdge.pickHint"),
    pickSummary: t("pdf:bookEdge.pickSummary", { count: "{{count}}", ranges: "{{ranges}}" }),
    pickClear: t("pdf:bookEdge.pickClear"),
    pickExport: t("pdf:bookEdge.pickExport"),
    pickExercises: t("pdf:bookEdge.pickExercises"),
    pickAdd: t("pdf:bookEdge.pickAdd"),
    pickRemove: t("pdf:bookEdge.pickRemove"),
    pickBusyExport: t("pdf:bookEdge.pickBusyExport"),
    pickBusyExercises: t("pdf:bookEdge.pickBusyExercises"),
    pickedLabel: t("pdf:bookEdge.pickedLabel"),
    openShort: t("pdf:bookEdge.openShort"),
    pageShort: t("pdf:bookEdge.pageShort", { page: "{{page}}" }),
    back: t("pdf:bookEdge.back", { page: "{{page}}" }),
    backDismiss: t("pdf:bookEdge.backDismiss"),
    zoomHint: t("pdf:bookEdge.zoomHint"),
    riffleOpen: t("pdf:bookEdge.riffleOpen"),
  }), [t]);

  const readerBar = useReaderBar(postToViewer, fileHash);
  const { handleEvent: handleBarEvent, color: highlightColor, setColor: setHighlightColor } = readerBar;

  const [panel, setPanel] = useState<"look" | "book" | null>(null);
  const closePanel = useCallback(() => setPanel(null), []);
  const [saving, setSaving] = useState(false);
  const closeSave = useCallback(() => setSaving(false), []);
  useEffect(() => {
    if (readerBar.saveRequest > 0) setSaving(true);
  }, [readerBar.saveRequest]);
  const editingPdf = readerBar.editing.active;
  useEffect(() => {
    if (!editingPdf) return undefined;
    // The menu it was opened from closes and leaves the keys nowhere.
    const timer = window.setTimeout(() => iframeRef.current?.contentWindow?.focus(), 100);
    return () => window.clearTimeout(timer);
  }, [editingPdf]);
  const [printing, setPrinting] = useState(false);
  const closePrint = useCallback(() => setPrinting(false), []);
  useEffect(() => {
    if (readerBar.printRequest > 0) setPrinting(true);
  }, [readerBar.printRequest]);
  const { syncPaper, ...pdfPaper } = usePdfPaper(settable ? null : fileHash, postToViewer, {
    printed: readerBar.bar?.printedPaper ?? null,
    tint: readerBar.bar?.tint ?? null,
  }, panel === "look");
  const paper = text ? text.look.paper : pdfPaper.paper;
  const bookPaper = useMemo<BookPaper>(() => ({ paper, inFile: !text && pdfPaper.keepsPrinted, tint: readerBar.bar?.tint ?? null }), [paper, pdfPaper.keepsPrinted, readerBar.bar?.tint, text]);
  const inkTheme = isLightPaper(paperColors(paper).paper) ? "light" : "dark";

  const [chosenBorderless, setChosenBorderless] = useState(() => loadBorderless(fileHash));
  // In a comic the page is the picture: nothing around it, unless asked for.
  const borderless = chosenBorderless ?? text?.pictures ?? false;
  const syncBorderless = useCallback(() => postToViewer(CMD_SET_BORDERLESS, { borderless }), [borderless, postToViewer]);
  const changeBorderless = useCallback((active: boolean) => {
    saveBorderless(fileHash, active);
    setChosenBorderless(active);
    postToViewer(CMD_SET_BORDERLESS, { borderless: active, ...(active ? { fit: text?.pictures ? "page" : "width" } : {}) });
  }, [fileHash, postToViewer, text?.pictures]);
  const changing = useLater(text?.changing ?? false, BUSY_DELAY_MS);

  useEffect(() => registerReaderBar(fileHash), [fileHash]);
  const barView = useBarVisibility(chromeless, readerBar.find.open || readerBar.editing.active, fileHash);

  const syncViewerTheme = useCallback(() => {
    postToViewer(CMD_SET_THEME, viewerTheme);
  }, [postToViewer, viewerTheme]);

  const notesStrings = useMemo(() => ({
    toolbar: t("notes:selection.toolbar"),
    highlight: t("notes:selection.highlight"),
    note: t("notes:selection.note"),
    attach: t("notes:selection.attach"),
    copy: t("notes:selection.copy"),
    translate: settable ? t("tabs:web.live.lookup.title") : t("learning:google.translate"),
  }), [settable, t]);

  const syncBookEdgeStrings = useCallback(() => {
    postToViewer(CMD_SET_STRINGS, {
      bookEdge: bookEdgeStrings,
      notes: notesStrings,
    });
  }, [postToViewer, bookEdgeStrings, notesStrings]);

  const { syncPickState, exportPages, pickExercises } = usePagePicking({ filePath, fileName, pagesFile: pages?.file, postToViewer });

  const subscribeToViewerEvents = useCallback((handler: (data: PdfViewerEvent) => void) => {
    viewerSubscribersRef.current.add(handler);
    return () => {
      viewerSubscribersRef.current.delete(handler);
    };
  }, []);

  const copyId = useRef(0);
  const collectCopy = useCallback((marks: CopyMark[], edits: boolean) => new Promise<CollectedCopy>((resolve, reject) => {
    const id = (copyId.current += 1);
    const timer = window.setTimeout(() => {
      stop();
      reject(new Error("the viewer did not answer"));
    }, COPY_LIMIT_MS);
    const stop = subscribeToViewerEvents((event) => {
      if (event.type !== EVT_COPY_COLLECTED || event.id !== id) return;
      window.clearTimeout(timer);
      stop();
      resolve(event);
    });
    postToViewer(CMD_COLLECT_COPY, { id, marks, edits });
  }), [postToViewer, subscribeToViewerEvents]);

  const previewId = useRef(PRINT_PREVIEW_IDS);
  const previewPage = useCallback((page: number, plain: boolean, edits = false) => new Promise<string | null>((resolve) => {
    const id = (previewId.current += 1);
    const done = (image: string | null) => {
      window.clearTimeout(timer);
      stop();
      resolve(image);
    };
    const timer = window.setTimeout(() => done(null), PREVIEW_LIMIT_MS);
    const stop = subscribeToViewerEvents((event) => {
      if (event.type === EVT_PAGE_PREVIEW && event.preview.id === id) done(event.preview.image);
    });
    postToViewer(CMD_PREVIEW_PAGE, { id, page, plain, edits, text: "" });
  }), [postToViewer, subscribeToViewerEvents]);

  const viewerChannel = useMemo<ChapterTrackerChannelOptions>(
    () => ({ postToViewer, subscribeToViewerEvents }),
    [postToViewer, subscribeToViewerEvents],
  );

  const handleChapterNavigate = useCallback(() => {
    restoreGenRef.current += 1;
  }, []);

  const chapterTracker = useChapterTracker(
    pages?.shownUrl ?? sourceUrl,
    fileHash,
    viewerChannel,
    documentReady,
    handleChapterNavigate,
  );

  const { outline } = chapterTracker;
  const chapterForPage = useCallback((page: number) => chapterTitleForPage(outline, page), [outline]);

  /** Loads the document again, where the reader was. */
  const reloadViewer = useCallback(() => {
    devRestoreStateRef.current = lastStateRef.current;
    restoreStartedRef.current = false;
    restoreCompletedRef.current = false;
    setDocumentReady(false);
    setViewerRevision((revision) => revision + 1);
  }, []);

  const goToPage = useCallback(
    (page: number) => {
      if (!page || !sourceUrl) {
        return;
      }
      restoreGenRef.current += 1;
      postToViewer(CMD_NAVIGATE, { page });
      setCurrentPage(page);
    },
    [postToViewer, sourceUrl],
  );

  // ---- Notes -------------------------------------------------------------
  const noteSource = useMemo<NoteSourceInput>(() => ({
    key: fileHash,
    kind: "book",
    title: (fileName ?? fileHash).replace(settable ? /\.[a-z0-9]{2,5}$/i : /\.pdf$/i, ""),
    fileType: settable ? "epub" : "pdf",
    filePath: filePath ?? null,
  }), [fileHash, fileName, filePath, settable]);

  const passagesRef = useRef<ReturnType<typeof usePassages>["passages"]>([]);
  /** The request already taken near its passage. */
  const nearbyRef = useRef(0);
  /** Finding a passage in a long book takes seconds: wait for it nearby, not at the cover. */
  const goNearby = useCallback(() => {
    const request = pendingRevealRef.current;
    const total = lastStateRef.current?.totalPages ?? 0;
    if (!request || total === 0 || nearbyRef.current === request.nonce) return;
    nearbyRef.current = request.nonce;
    const { locator, position } = request.anchor;
    // An imported quotation only knows its place among the other ones, not in the book.
    if (locator.format !== "quote" && position > 0 && position < 1) goToPage(Math.max(1, Math.round(position * total)));
  }, [goToPage]);
  const revealPassage = useCallback((request: RevealRequest) => {
    const { locator } = request.anchor;
    if (!settable && locator.format !== "pdf" && !request.anchor.page) return;
    const page = locator.format === "pdf"
      ? locator.page
      : passagesRef.current.find(({ anchor }) => anchor.id === request.anchor.id)?.page ?? (settable ? undefined : request.anchor.page ?? undefined);
    if (!documentReady || page === undefined) {
      pendingRevealRef.current = request;
      if (documentReady) goNearby();
      return;
    }
    goToPage(page);
    postToViewer(CMD_FLASH_NOTE, { noteId: request.anchor.noteId });
  }, [documentReady, goNearby, goToPage, postToViewer, settable]);

  const readerNotes = useReaderNotes(noteSource, revealPassage);
  const { notebookVisible, toggleNotebook } = useNotebookControls();
  const { passages, handleEvent: handlePassageEvent } = usePassages(fileHash, pages, readerNotes.notes, documentReady, postToViewer);
  passagesRef.current = passages;

  useEffect(() => {
    if (!documentReady || !pendingRevealRef.current) return;
    const request = pendingRevealRef.current;
    pendingRevealRef.current = null;
    revealPassage(request);
  }, [documentReady, passages, revealPassage]);

  const noteHighlights = useMemo<PdfNoteHighlight[]>(() => settable ? passages.map(({ note, page, top, text }) => ({
    id: note.id,
    title: noteDisplayTitle(note, 140),
    fill: highlightFill(note.color, inkTheme),
    swatch: NOTE_SWATCHES[note.color],
    marker: !isHighlightOnly(note),
    rects: [],
    find: { page, top, text },
  })) : readerNotes.notes.flatMap((note) => {
    const rects = note.anchors.flatMap((anchor) =>
      anchor.sourceKey === fileHash && anchor.locator.format === "pdf" ? anchor.locator.rects : []);
    if (rects.length === 0) return [];
    return [{
      id: note.id,
      title: noteDisplayTitle(note, 140),
      fill: highlightFill(note.color, inkTheme),
      swatch: NOTE_SWATCHES[note.color],
      marker: !isHighlightOnly(note),
      rects,
    }];
  }), [fileHash, inkTheme, passages, readerNotes.notes, settable]);

  const { openNoteId, dismissNote } = readerNotes;
  useEffect(() => {
    postToViewer(CMD_SET_ACTIVE_NOTE, { noteId: openNoteId });
  }, [openNoteId, postToViewer]);

  const markedNotes = useMemo<MarkedNote[]>(() => (settable
    ? passages.map(({ note, page, top, text: words }) => ({ note, mark: { page, top, text: words, rects: [] } }))
    : readerNotes.notes.flatMap((note) => note.anchors.flatMap(({ sourceKey, locator, excerpt }) =>
      (sourceKey === fileHash && locator.format === "pdf" && locator.rects.length > 0
        ? [{ note, mark: { page: locator.page, top: 0, text: excerpt ?? "", rects: locator.rects } }]
        : [])))), [fileHash, passages, readerNotes.notes, settable]);

  /** Page on screen now; null for a note that is not on any. */
  const pageOfNote = useCallback((note: Note) => (settable
    ? passages.find((passage) => passage.note.id === note.id)?.page
    : note.anchors.find((anchor) => anchor.sourceKey === fileHash && anchor.page)?.page) ?? null, [fileHash, passages, settable]);
  const openNote = useCallback((note: Note, page: number) => {
    goToPage(page);
    postToViewer(CMD_FLASH_NOTE, { noteId: note.id });
  }, [goToPage, postToViewer]);

  const noteContext = useMemo<PdfNoteContext>(() => ({
    attachTitle: readerNotes.attachTarget?.title ?? null,
    colors: NOTE_COLORS.map((color) => ({ id: color, swatch: NOTE_SWATCHES[color], label: t(`notes:color.${color}`) })),
    lastColor: highlightColor,
    translate: settable || googleTranslateOn,
  }), [googleTranslateOn, highlightColor, readerNotes.attachTarget?.title, settable, t]);

  const syncNotes = useCallback(() => {
    postToViewer(CMD_SET_HIGHLIGHTS, { highlights: noteHighlights });
    postToViewer(CMD_SET_NOTE_CONTEXT, { ...noteContext });
  }, [noteContext, noteHighlights, postToViewer]);

  const frameRect = useCallback((rect: { left: number; top: number; width: number; height: number }) => {
    const frame = iframeRef.current?.getBoundingClientRect();
    return { left: rect.left + (frame?.left ?? 0), top: rect.top + (frame?.top ?? 0), width: rect.width, height: rect.height };
  }, []);

  const handleNoteEvent = useCallback((data: PdfViewerEvent) => {
    if (data.type === EVT_NOTE_SELECTION && data.action === "highlight") {
      const used = NOTE_COLORS.find((candidate) => candidate === data.color);
      if (used) setHighlightColor(used);
    }
    if (data.type === EVT_POINTER_INSIDE) {
      const frame = iframeRef.current?.getBoundingClientRect();
      if (frame) pointerOverPages(frame.left + data.x, frame.top + data.y);
      return;
    }
    if (data.type === EVT_NOTE_DISMISS) {
      dismissNote();
      return;
    }
    if (data.type === EVT_NOTE_ACTIVATE) {
      readerNotes.activateNote(data.noteId, frameRect(data.rect));
      return;
    }
    if (data.type !== EVT_NOTE_SELECTION) return;
    const { selection } = data;
    if (settable) {
      const { spot, sentence } = selection;
      if (data.action === "translate") {
        const text = selection.text.replace(/-\s*\n\s*/g, "").replace(/\s+/g, " ").trim();
        setLookup({ selection: { text, sentence: sentence ?? text, context: sentence ?? text, lang: null }, rect: frameRect(data.rect) });
        return;
      }
      const rect = frameRect(data.rect);
      const color = NOTE_COLORS.find((candidate) => candidate === data.color);
      if (!spot || !pages) return;
      void pages.findPlace(spot).then((place) => {
        if (!place) return;
        const draft: SelectionDraft = {
          source: noteSource,
          anchor: {
            sourceKey: fileHash,
            locator: { format: "text", place },
            excerpt: selection.text,
            position: Math.min(1, Math.max(0, pages.printedPage(selection.page) - 1) / Math.max(1, pages.printedTotal)),
            page: null,
            chapter: chapterTitleForPage(chapterTracker.outline, selection.page),
          },
        };
        if (data.action === "highlight") void readerNotes.highlight(draft, color);
        else if (data.action === "attach") void readerNotes.attachToActive(draft);
        else readerNotes.startNote(draft, rect);
      });
      return;
    }
    const totalPages = lastStateRef.current?.totalPages ?? 0;
    const firstRect = selection.rects.find((rect) => rect.page === selection.page) ?? selection.rects[0];
    const draft: SelectionDraft = {
      source: noteSource,
      anchor: {
        sourceKey: fileHash,
        locator: { format: "pdf", page: selection.page, rects: selection.rects },
        excerpt: selection.text,
        position: pdfPosition(selection.page, firstRect?.top ?? 0, totalPages),
        page: selection.page,
        chapter: chapterTitleForPage(chapterTracker.outline, selection.page),
      },
    };
    if (data.action === "translate") {
      setTranslateRequest({ text: selection.text, rect: frameRect(data.rect) });
      return;
    }
    if (data.action === "highlight") {
      const color = NOTE_COLORS.find((candidate) => candidate === data.color);
      void readerNotes.highlight(draft, color);
    } else if (data.action === "attach") {
      void readerNotes.attachToActive(draft);
    } else {
      readerNotes.startNote(draft, frameRect(data.rect));
    }
  }, [dismissNote, chapterTracker.outline, fileHash, frameRect, noteSource, pages, readerNotes, setHighlightColor, settable]);

  const restoreViewerState = useCallback(async () => {
    if (settable || !sourceUrl || restoreStartedRef.current) {
      return;
    }

    restoreStartedRef.current = true;

    try {
      const snapshot = devRestoreStateRef.current;
      devRestoreStateRef.current = null;
      const saved = snapshot ? toReadingState(snapshot) : await loadState();
      postToViewer(CMD_RESTORE, {
        page: saved.currentPage,
        currentScale: saved.currentZoom,
        scrollTop: saved.currentScroll,
      });
    } catch (error) {
      restoreCompletedRef.current = true;
      if (import.meta.env.DEV) {
        console.warn("[PDF.js] Failed to restore viewer state:", error);
      }
    }
  }, [loadState, postToViewer, settable, sourceUrl]);

  const handleSessionFinished = useCallback(
    (info: { initialPage: number; finalPage: number }) => {
      onReadingInfo({
        totalWords: 0,
        initialPage: info.initialPage,
        finalPage: info.finalPage,
      });
    },
    [onReadingInfo],
  );

  useSessionTracker(
    hasSessionStarted,
    hasSessionFinished,
    pages ? pages.printedPage(currentPage) : currentPage,
    handleSessionFinished,
  );

  useEffect(() => window.api?.onBookFileReplaced?.(({ from }) => {
    savedOver.add(from);
    postToViewer(CMD_FORGET_EDITS, { fileHash: from });
  }), [postToViewer]);

  const failuresRef = useRef(0);
  const recoverDocument = useCallback(async () => {
    failuresRef.current += 1;
    const again = pages ? await pages.recover() : failuresRef.current === 1;
    if (again) reloadViewer();
    else if (!pages) setLoadError(translate("pdf:viewer.loadFailed"));
  }, [pages, reloadViewer]);

  // Connected before any message of the viewer is handled.
  useLayoutEffect(() => pages?.connect(postToViewer), [pages, postToViewer]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const data = parsePdfViewerMessage(event, iframeRef.current?.contentWindow);
      if (!data) {
        return;
      }

      viewerSubscribersRef.current.forEach((handler) => handler(data));
      pages?.handleEvent(data);
      handlePassageEvent(data);
      handleBarEvent(data);

      if (data.type === EVT_TOGGLE_CHAPTERS) {
        onToggleChapters?.();
      } else if (data.type === EVT_NOTE_SELECTION || data.type === EVT_NOTE_ACTIVATE || data.type === EVT_NOTE_DISMISS || data.type === EVT_POINTER_INSIDE) {
        handleNoteEvent(data);
      } else if (data.type === EVT_OPEN_LINK) {
        void window.api?.webOpenExternal(data.url);
      } else if (data.type === EVT_EXPORT_PAGES) {
        void exportPages(data.pages);
      } else if (data.type === EVT_REQUEST_EXERCISE_PAGES) {
        void pickExercises();
      } else if (data.type === EVT_RESTORE_COMPLETE) {
        restoreCompletedRef.current = true;
      } else if (data.type === "lyceum-pdfjs:ready") {
        syncViewerTheme();
        syncPaper();
        syncBorderless();
        syncBookEdgeStrings();
        syncPickState();
        syncNotes();
      } else if (data.type === EVT_DOCUMENT_FAILED) {
        void recoverDocument();
      } else if (data.type === EVT_DOCUMENT_READY) {
        failuresRef.current = 0;
        setLoadError(null);
        // The viewer it was said to first may have closed before it was done.
        for (const from of savedOver) postToViewer(CMD_FORGET_EDITS, { fileHash: from });
        markPerf("lyceum:pdf-document-ready");
        syncViewerTheme();
        syncPaper();
        syncBookEdgeStrings();
        syncPickState();
        syncNotes();
        setDocumentReady(true);
        void restoreViewerState();
      } else if (data.type === EVT_STATE_CHANGED) {
        lastStateRef.current = data.state;
        goNearby();
        setCurrentPage(data.state.page);
        if (data.state.totalPages > 0) onTotalBookPages(pages?.printedTotal ?? data.state.totalPages);
        if (restoreCompletedRef.current) scheduleSave(toReadingState(data.state));
      }
    };

    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [exportPages, goNearby, handleBarEvent, handleNoteEvent, handlePassageEvent, onToggleChapters, onTotalBookPages, pages, pickExercises, recoverDocument, restoreViewerState, scheduleSave, syncBookEdgeStrings, syncBorderless, syncNotes, syncPaper, syncPickState, syncViewerTheme, postToViewer]);

  useEffect(() => {
    syncViewerTheme();
  }, [syncViewerTheme]);

  useEffect(() => {
    syncBookEdgeStrings();
  }, [syncBookEdgeStrings]);

  useEffect(() => {
    const hot = import.meta.hot;
    if (!hot) return;
    hot.on("lyceum:pdfjs-overlay-changed", reloadViewer);
    return () => hot.off("lyceum:pdfjs-overlay-changed", reloadViewer);
  }, [reloadViewer]);

  useEffect(() => {
    syncNotes();
  }, [syncNotes]);

  useEffect(() => {
    if (!documentReady) return;
    const landmarks: BookLandmark[] = settable ? passages.map(({ note, page, text }) => {
      const highlight = isHighlightOnly(note);
      return {
        page,
        kind: highlight ? "highlight" as const : "note" as const,
        noteId: note.id,
        color: NOTE_SWATCHES[note.color],
        label: (highlight ? text : noteDisplayTitle(note, 70)).replace(/\s+/g, " ").trim().slice(0, 70),
      };
    }) : readerNotes.notes.flatMap((note) => note.anchors
      .filter((anchor) => anchor.sourceKey === fileHash && anchor.page)
      .map((anchor) => {
        const highlight = isHighlightOnly(note);
        const rect = anchor.locator.format === "pdf" ? anchor.locator.rects.find((item) => item.page === anchor.page) : undefined;
        return {
          page: anchor.page!,
          kind: highlight ? "highlight" as const : "note" as const,
          noteId: note.id,
          color: NOTE_SWATCHES[note.color],
          label: (highlight ? anchor.excerpt ?? "" : noteDisplayTitle(note, 70)).replace(/\s+/g, " ").trim().slice(0, 70),
          offset: rect ? rect.top + rect.height / 2 : undefined,
        };
      }));
    postToViewer(CMD_SET_BOOK_LANDMARKS, { landmarks });
  }, [documentReady, fileHash, passages, postToViewer, readerNotes.notes, settable]);

  useEffect(() => {
    restoreStartedRef.current = false;
    restoreCompletedRef.current = false;
    lastStateRef.current = null;
    devRestoreStateRef.current = null;
    setDocumentReady(false);
    setCurrentPage(1);
    // One for this book was asked for before the reader opened.
    if (pendingRevealRef.current?.sourceKey !== fileHash) pendingRevealRef.current = null;
    setLoadError(null);
  }, [fileHash, sourceUrl]);

  useEffect(() => {
    if (!sourceUrl) {
      return;
    }

    const saveInterval = setInterval(() => {
      const state = lastStateRef.current;
      if (state && restoreCompletedRef.current) void saveNow(toReadingState(state));
    }, SAVE_NOW_INTERVAL_MS);

    const handleBeforeUnload = () => {
      const state = lastStateRef.current;
      if (state && restoreCompletedRef.current) {
        void saveNow(toReadingState(state));
      }
    };

    window.addEventListener("beforeunload", handleBeforeUnload);

    return () => {
      clearInterval(saveInterval);
      window.removeEventListener("beforeunload", handleBeforeUnload);

      const state = lastStateRef.current;
      if (state && restoreCompletedRef.current) {
        void saveNow(toReadingState(state));
      }
    };
  }, [saveNow, sourceUrl]);

  if (!viewerUrls) {
    return (
      <div className="flex h-full items-center justify-center px-6 text-center text-sm text-foreground-muted">
        {translate("pdf:viewer.secureUrlFailed")}
      </div>
    );
  }

  const viewerUrl = new URL(viewerUrls.viewerUrl);
  if (viewerRevision > 0) viewerUrl.searchParams.set("revision", String(viewerRevision));

  return (
    <div
      className="relative flex h-full w-full flex-col bg-background"
      onKeyDown={(event) => {
        if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
        const key = event.key.toLowerCase();
        if (key !== "f" && key !== "s" && key !== "p") return;
        event.preventDefault();
        if (key === "f") readerBar.find.onOpen();
        else if (key === "s") setSaving(true);
        else setPrinting(true);
      }}
    >
      {barView.hides && !barView.visible && (
        <div aria-hidden data-reader-edge={fileHash} className="absolute inset-x-0 top-0 z-40 h-1.5" onPointerEnter={barView.reveal} />
      )}
      {barView.visible && (
        <div
          className={`${barView.hides ? "absolute inset-x-0 top-0 shadow-lg" : "relative"} z-40`}
          style={barView.below > 0 ? { transform: `translateY(${barView.below}px)` } : undefined}
          data-reader-bar={fileHash}
          // One of the bars over the page: any of them in use keeps all.
          data-reader-chrome={barView.hides && barView.below > 0 ? "" : undefined}
        >
        <ReaderBar
          autoHide={{ active: barView.autoHide, onToggle: barView.toggle }}
          bar={readerBar.bar}
          chapter={chapterForPage(readerBar.bar?.page ?? currentPage)}
          chaptersOpen={showChapters}
          onToggleChapters={() => onToggleChapters?.()}
          chapterForPage={chapterForPage}
          preview={readerBar.preview}
          pageFocusRequest={readerBar.pageFocus}
          requestPreview={readerBar.requestPreview}
          onGo={readerBar.go}
          onAction={readerBar.act}
          onSave={() => setSaving(true)}
          onPrint={() => setPrinting(true)}
          sheet={{ open: panel === "book", onToggle: () => setPanel((current) => (current === "book" ? null : "book")) }}
          find={readerBar.find}
          highlighter={readerBar.highlighter}
          notes={{ open: notebookVisible, onToggle: toggleNotebook }}
          appearance={{ open: panel === "look", busy: changing, onToggle: () => setPanel((current) => (current === "look" ? null : "look")) }}
          editing={settable ? undefined : readerBar.editing}
          onTranslate={googleTranslateOn ? (rect) => setTranslateRequest({ text: "", rect }) : undefined}
        />
        {readerBar.editing.active && !settable && (
          <EditBar
            state={readerBar.editing.state}
            modified={Boolean(readerBar.bar?.modified)}
            send={readerBar.editing.send}
            onSave={() => setSaving(true)}
            onDone={() => readerBar.editing.onChange(false)}
            onRelease={() => iframeRef.current?.contentWindow?.focus()}
          />
        )}
        </div>
      )}
      <div className="@container relative flex min-h-0 w-full flex-1">
      {showChapters && !chromeless && (
        // At its full width from the first frame: a panel that grows has the
        // pages laid out again, and shaking, on every frame of the way.
        <div className="lyceum-panel-in-left h-full flex-shrink-0">
          <ChapterSidebar tracker={chapterTracker} onClose={() => onCloseChapters?.()} />
        </div>
      )}

      <div className="relative min-w-0 flex-1" aria-busy={changing}>
        {changing && (
          <div role="progressbar" aria-label={t("pdf:look.changing")} className="pointer-events-none absolute inset-x-0 top-0 z-10 h-0.5 overflow-hidden bg-primary-muted">
            <div className="lyceum-busy-bar h-full w-1/3 bg-primary" />
          </div>
        )}
        {loadError && (
          <div className="absolute inset-x-4 top-4 z-10 rounded-sm border border-destructive/70 bg-destructive px-3 py-2 text-sm text-destructive-foreground shadow-lg">
            {loadError}
          </div>
        )}

        <iframe
          ref={iframeRef}
          data-tells-pointer=""
          key={viewerUrl.toString()}
          src={viewerUrl.toString()}
          title={
            fileName
              ? t("pdf:viewer.frameTitle", { name: fileName })
              : t("pdf:viewer.frameTitleNoName")
          }
          className="h-full w-full border-0 bg-background"
          sandbox="allow-scripts allow-same-origin allow-downloads"
          onLoad={() => {
            syncViewerTheme();
            syncBookEdgeStrings();
            // The file changed under it: the shortcuts of the reader go on.
            if (document.activeElement === document.body) iframeRef.current?.focus();
          }}
          onError={() => {
            setLoadError(translate("pdf:viewer.loadFailed"));
          }}
        />
      </div>
      {panel === "look" && !chromeless && (
        <LookPanel text={text} pdf={text ? undefined : pdfPaper} bar={readerBar.bar} borderless={{ active: borderless, onChange: changeBorderless }} onAction={readerBar.act} onClose={closePanel} />
      )}
      {panel === "book" && !chromeless && (
        <OpenBookEditor
          fileHash={fileHash}
          place={{
            page: pages ? pages.printedPage(currentPage) : currentPage,
            total: pages?.printedTotal ?? readerBar.bar?.total ?? 0,
            chapter: chapterForPage(currentPage),
            pageOfNote,
            onOpenNote: (note, page) => { closePanel(); openNote(note, page); },
          }}
          onClose={closePanel}
        />
      )}
      </div>

      {saving && (
        <SaveCopyDialog
          fileHash={fileHash}
          fileName={fileName}
          filePath={filePath}
          marked={markedNotes}
          paper={bookPaper}
          edited={!settable && Boolean(readerBar.bar?.modified)}
          marksLayer={loadMarksLayer(fileHash)}
          page={currentPage}
          pagesFile={pages?.file}
          collect={collectCopy}
          previewPage={previewPage}
          onClose={closeSave}
        />
      )}
      {printing && (
        <PrintDialog
          fileHash={fileHash}
          filePath={filePath}
          title={(fileName ?? "").replace(/\.[a-z0-9]{2,5}$/i, "")}
          page={currentPage}
          totalPages={readerBar.bar?.total ?? currentPage}
          chapter={chapterPages(outline, currentPage, readerBar.bar?.total ?? currentPage)}
          marked={markedNotes}
          paper={bookPaper}
          edited={!settable && Boolean(readerBar.bar?.modified)}
          marksLayer={loadMarksLayer(fileHash)}
          pagesFile={pages?.file}
          collect={collectCopy}
          previewPage={previewPage}
          onClose={closePrint}
        />
      )}
      {readerNotes.overlay}
      {lookup && (
        <LiveLookupCard key={lookup.selection.text} selection={lookup.selection} rect={lookup.rect} pageUrl={`https://${fileHash.slice(0, 40)}.book.invalid/`} onClose={closeLookup} />
      )}
      {translateRequest && (
        <TranslatePopover
          text={translateRequest.text}
          rect={translateRequest.rect}
          sourceLanguage="auto"
          targetLanguage={learningSettings.nativeLanguage}
          onClose={closeTranslate}
        />
      )}
    </div>
  );
}
