import PdfThumbnails from "./PdfThumbnails";
import { translate, useTranslation } from "../i18n";


import { rotateReaderRect } from "./readerModel";
import { capturePdfAnchor, restorePdfAnchor } from "./pdfViewport";
import { ReaderTools, useReaderHistory } from "./ReaderTools";
import { useReaderData } from "./ReaderData";
import type { ReaderLocator } from "./readerModel";
import {
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  FileText,
  ListTree,
  Loader2,
  Minus,
  Moon,
  MoreHorizontal,
  NotebookPen,
  PanelRight,
  Plus,
  RotateCw,
  Search,
  Settings2,
  Sun,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  PDFDocumentLoadingTask,
  PDFDocumentProxy,
} from "pdfjs-dist";
import type {
  EventBus,
  PDFFindController,
  PDFLinkService,
  PDFViewer,
} from "pdfjs-dist/web/pdf_viewer.mjs";
import { loadPdfJs, sharedPdfWorker } from "./reader/pdf/sharedPdfWorker";
import { createPdfSource } from "./reader/pdf/rangeTransport";
import { PagePreviewStore, missingNeighbours, previewWindow } from "./reader/pdf/pagePreviews";
import { createTapSequencer } from "./reader/tapSequence";
import { ReadingModeSwitch } from "./ReadingModeSwitch";
import "pdfjs-dist/web/pdf_viewer.css";
import "./PdfPane.css";
import { deviceCanvasBudget } from "./reader/pdf/canvasBudget";
import { attachPinchZoom } from "./reader/pdf/pinchZoom";
import { zoomKeepingAnchor } from "./reader/pdf/zoomAnchor";
import { isInteractiveTarget, tapAction } from "./reader/tapZones";
import {
  DEFAULT_PDF_READER_PREFERENCES,
  clampPdfValue,
  flattenPdfOutline,
  formatPdfFileSize,
  formatPdfProgress,
  getPdfStorageId,
  parsePdfReaderPreferences,
  parseStoredPdfBookmarks,
  type FlatPdfOutlineItem,
  type PdfOutlineItem,
  type PdfReaderLayout,
  type PdfReaderPreferences,
  type PdfReaderTheme,
} from "./pdfReaderModel";

interface PdfPaneProps {
  bookId?: string;
  initialRotation?: number;
  onRotationChange?: (rotation: number) => void;
  dataUrl?: string;
  title?: string;
  fileName?: string;
  fileSize?: number;
  currentPage: number;
  initialZoom?: number;
  onPageChange: (page: number) => void;
  onPageCountChange: (pageCount: number) => void;
  onZoomChange?: (zoom: number) => void;
  onClose?: () => void;
  onRegister?: () => void;
  /** Switches this book to .lyceum reading (remembered per book). */
  onLearn?: () => void;
}

type NavigationTab = "outline" | "thumbnails" | "bookmarks";

interface PdfRuntime {
  pdf: PDFDocumentProxy | null;
  viewer: PDFViewer;
  eventBus: EventBus;
  linkService: PDFLinkService;
  findController: PDFFindController;
}

interface PdfMetadata {
  title?: string;
  author?: string;
  subject?: string;
  creator?: string;
  producer?: string;
}

interface FindStatus {
  current: number;
  total: number;
  state: number;
}

const PREFERENCES_KEY = "lyceum:pdf-reader:preferences:v2";
const FIND_PENDING = 3;
const FIND_NOT_FOUND = 1;

function dataUrlToUint8Array(dataUrl: string) {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) throw new Error(translate("mobile:pdf.storedFileInvalid"));
  const metadata = dataUrl.slice(0, comma);
  const payload = dataUrl.slice(comma + 1);
  if (!metadata.includes(";base64")) return new TextEncoder().encode(decodeURIComponent(payload));
  const binary = atob(payload);
  const bytes = new Uint8Array(binary.length);
  const chunkSize = 32_768;
  for (let offset = 0; offset < binary.length; offset += chunkSize) {
    const end = Math.min(binary.length, offset + chunkSize);
    for (let index = offset; index < end; index += 1) bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function readPreferences() {
  try {
    return parsePdfReaderPreferences(localStorage.getItem(PREFERENCES_KEY));
  } catch {
    return DEFAULT_PDF_READER_PREFERENCES;
  }
}

function getFriendlyPdfError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error || "");
  if (/password/i.test(message)) return translate("mobile:pdf.errorPassword");
  if (/invalid|malformed|format/i.test(message)) return translate("mobile:pdf.errorDamaged");
  if (/missing pdf/i.test(message)) return translate("mobile:pdf.errorMissing");
  if (/memory|allocation/i.test(message)) return translate("mobile:pdf.errorTooLarge");
  return message || translate("mobile:pdf.errorOpenFailed");
}

function getFindLabel(status: FindStatus, query: string) {
  if (query.trim().length < 2) return translate("mobile:pdf.findHint");
  if (status.state === FIND_PENDING) return translate("mobile:pdf.findSearching");
  if (status.state === 0) return translate("mobile:pdf.findPreparing");
  if (status.state === FIND_NOT_FOUND || status.total === 0) return translate("mobile:pdf.findNone");
  return translate("mobile:pdf.findProgress", { current: status.current, total: status.total });
}

export default function PdfPane({
  bookId, initialRotation = 0, onRotationChange,
  dataUrl,
  title,
  fileName,
  fileSize,
  currentPage,
  initialZoom = 1,
  onPageChange,
  onPageCountChange,
  onZoomChange,
  onClose,
  onRegister,
  onLearn,
}: PdfPaneProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const viewerElementRef = useRef<HTMLDivElement | null>(null);
  const runtimeRef = useRef<PdfRuntime | null>(null);
  const loadingTaskRef = useRef<PDFDocumentLoadingTask | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const controlsTimerRef = useRef<number | undefined>(undefined);
  const zoomSaveTimerRef = useRef<number | undefined>(undefined);
  const passwordCallbackRef = useRef<((password: string) => void) | null>(null);
  const layoutInitializedRef = useRef(false);
  const initialPageRef = useRef(Math.max(1, currentPage || 1));
  // Low-resolution previews on disk: shown while pdf.js draws, so the saved
  // page appears at once and fast scrolling never shows a blank page.
  const previews = useMemo(() => new PagePreviewStore(bookId || ""), [bookId]);
  const openPreviewUrl = useMemo(() => previews.url(initialPageRef.current), [previews]);
  const appliedPreviewsRef = useRef(new Set<number>());
  // A book reopened zoomed in shows its preview at that zoom, left-aligned like pdf.js places it.
  const openPreviewStyle = useMemo<React.CSSProperties | undefined>(() => {
    const fit = previews.fitScale;
    if (!fit || !(initialZoom > 1.02)) return undefined;
    const factor = initialZoom / fit;
    return factor > 1.02 ? { width: `calc((100% - 40px) * ${factor.toFixed(3)})`, maxWidth: "none", marginLeft: "20px" } : undefined;
  }, [previews, initialZoom]);
  const onPageChangeRef = useRef(onPageChange);
  const onPageCountChangeRef = useRef(onPageCountChange);
  const onZoomChangeRef = useRef(onZoomChange);

  const [pageCount, setPageCount] = useState(0);
  const [pageNumber, setPageNumber] = useState(Math.max(1, currentPage || 1));
  const [pageLabels, setPageLabels] = useState<string[] | null>(null);
  const [scale, setScale] = useState(clampPdfValue(initialZoom || 1, 0.5, 5));
  const [rotation, setRotation] = useState(initialRotation);
  const [selection, setSelection] = useState<{ locator: ReaderLocator; text: string }>();
  const [crop, setCrop] = useState(0);
  const [column, setColumn] = useState<"full" | "left" | "right">("full");
  const [contrast, setContrast] = useState(100);
  const { data: readerData, ready: annotationsReady, add: addAnnotation, edit: editAnnotation } = useReaderData();
  const history = useReaderHistory({ format: "pdf", page: pageNumber }, (l) => { if (l.format === "pdf" && runtimeRef.current) runtimeRef.current.viewer.currentPageNumber = l.page; });
  const [loadingProgress, setLoadingProgress] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryToken, setRetryToken] = useState(0);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [navigationOpen, setNavigationOpen] = useState(false);
  const [navigationTab, setNavigationTab] = useState<NavigationTab>("outline");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [findStatus, setFindStatus] = useState<FindStatus>({ current: 0, total: 0, state: 0 });
  const [outline, setOutline] = useState<FlatPdfOutlineItem[]>([]);
  const [metadata, setMetadata] = useState<PdfMetadata>({});
  const [fingerprint, setFingerprint] = useState("");
  const [bookmarks, setBookmarks] = useState<number[]>([]);
  const [preferences, setPreferences] = useState<PdfReaderPreferences>(readPreferences);
  const [jumpOpen, setJumpOpen] = useState(false);
  const [jumpValue, setJumpValue] = useState(String(pageNumber));
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [passwordError, setPasswordError] = useState(false);

  const { t } = useTranslation();
  const documentTitle = metadata.title?.trim() || title?.trim() || fileName?.trim() || t("mobile:pdf.documentTitle");
  const progress = formatPdfProgress(pageNumber, pageCount);
  const currentLabel = pageLabels?.[pageNumber - 1] || String(pageNumber);
  const storageId = getPdfStorageId(fingerprint, `${fileName || title || "document"}-${fileSize || dataUrl?.length || 0}`);
  const durableBookmarks = readerData.annotations.filter(a => !a.deletedAt && a.bookId === bookId && a.type === "bookmark" && a.locator.format === "pdf");
  const isBookmarked = bookmarks.includes(pageNumber) || durableBookmarks.some(a => a.locator.format === "pdf" && a.locator.page === pageNumber);

  useEffect(() => {
    onPageChangeRef.current = onPageChange;
    onPageCountChangeRef.current = onPageCountChange;
    onZoomChangeRef.current = onZoomChange;
  }, [onPageChange, onPageCountChange, onZoomChange]);

  const scheduleControlsHide = useCallback((delay = 4200) => {
    window.clearTimeout(controlsTimerRef.current);
    if (navigationOpen || settingsOpen || searchOpen || jumpOpen || passwordOpen) return;
    controlsTimerRef.current = window.setTimeout(() => setControlsVisible(false), delay);
  }, [jumpOpen, navigationOpen, passwordOpen, searchOpen, settingsOpen]);

  const showControls = useCallback(() => {
    setControlsVisible(true);
    scheduleControlsHide();
  }, [scheduleControlsHide]);

  useEffect(() => {
    if (controlsVisible) scheduleControlsHide();
    return () => window.clearTimeout(controlsTimerRef.current);
  }, [controlsVisible, scheduleControlsHide]);

  useEffect(() => {
    try {
      localStorage.setItem(PREFERENCES_KEY, JSON.stringify(preferences));
    } catch {
      // Reading must remain available when the WebView denies storage.
    }
  }, [preferences]);

  useEffect(() => {
    if (!pageCount) return;
    try {
      setBookmarks(parseStoredPdfBookmarks(localStorage.getItem(`lyceum:pdf-reader:bookmarks:${storageId}`), pageCount));
    } catch {
      setBookmarks([]);
    }
  }, [pageCount, storageId]);

  useEffect(() => {
    if (!annotationsReady || !bookId || !bookmarks.length) return;
    for (const page of bookmarks) {
      const exists = readerData.annotations.some(a => a.bookId === bookId && a.type === "bookmark" && a.locator.format === "pdf" && a.locator.page === page);
      if (!exists) addAnnotation(bookId, "bookmark", { format: "pdf", page }, `Página ${page}`);
    }
  }, [addAnnotation, annotationsReady, bookId, bookmarks, readerData.annotations]);

  // Only jumps requested from outside move the viewer. Pages the viewer itself
  // reported (scrolling, zooming) come back here late through the parent's
  // state and must not pull the document back to an older page.
  const reportedPagesRef = useRef(new Set<number>());
  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!runtime?.viewer || !pageCount) return;
    if (reportedPagesRef.current.has(currentPage)) return;
    const nextPage = clampPdfValue(currentPage || 1, 1, pageCount);
    if (Math.abs(nextPage - runtime.viewer.currentPageNumber) > 1) runtime.viewer.currentPageNumber = nextPage;
  }, [currentPage, pageCount]);

  useEffect(() => {
    let disposed = false;
    let loadedPdf: PDFDocumentProxy | undefined;
    const abortController = new AbortController();
    abortRef.current?.abort();
    abortRef.current = abortController;

    async function loadDocument() {
      if (!dataUrl || !viewportRef.current || !viewerElementRef.current) return;
      setIsLoading(true);
      setLoadingProgress(0);
      setError(null);
      setPageCount(0);
      setOutline([]);
      setMetadata({});
      setPageLabels(null);
      setFindStatus({ current: 0, total: 0, state: 0 });
      layoutInitializedRef.current = false;

      try {
        // pdf_viewer.mjs reads globalThis.pdfjsLib while the module is being
        // evaluated. Import the core first so slow Android WebViews cannot win
        // the race and initialize the viewer before that global exists.
        performance.mark("pdf:load-start");
        const pdfjs = await loadPdfJs();
        const viewerModule = await import("pdfjs-dist/web/pdf_viewer.mjs");
        if (disposed) return;
        performance.mark("pdf:modules");
        const worker = await sharedPdfWorker();

        const eventBus = new viewerModule.EventBus();
        const linkService = new viewerModule.PDFLinkService({
          eventBus,
          externalLinkTarget: viewerModule.LinkTarget.BLANK,
          externalLinkRel: "noopener noreferrer nofollow",
        });
        const findController = new viewerModule.PDFFindController({ eventBus, linkService, updateMatchesCountOnProgress: true });
        const viewerOptions = {
          container: viewportRef.current,
          viewer: viewerElementRef.current,
          eventBus,
          linkService,
          findController,
          textLayerMode: 1,
          annotationMode: pdfjs.AnnotationMode.ENABLE_FORMS,
          annotationEditorMode: pdfjs.AnnotationEditorType.DISABLE,
          enablePermissions: true,
          enableHWA: true,
          supportsPinchToZoom: true,
          maxCanvasPixels: deviceCanvasBudget(),
          abortSignal: abortController.signal,
        } as ConstructorParameters<typeof viewerModule.PDFViewer>[0] & { abortSignal: AbortSignal };
        const viewer = new viewerModule.PDFViewer(viewerOptions);
        linkService.setViewer(viewer);

        const applied = appliedPreviewsRef.current;
        applied.clear();
        const syncPreviews = () => {
          if (!previews.enabled || disposed) return;
          const total = viewer.pagesCount;
          if (!total) return;
          const current = viewer.currentPageNumber;
          const { first, last } = previewWindow(current, total, 6);
          for (let page = first; page <= last; page += 1) {
            if (applied.has(page)) continue;
            const url = previews.url(page);
            const div = viewer.getPageView(page - 1)?.div as HTMLElement | undefined;
            if (!url || !div) continue;
            div.style.backgroundImage = `url("${url}")`;
            div.dataset.preview = "1";
            applied.add(page);
          }
          for (const page of applied) {
            if (Math.abs(page - current) <= 12) continue;
            const div = viewer.getPageView(page - 1)?.div as HTMLElement | undefined;
            if (div) { div.style.backgroundImage = ""; delete div.dataset.preview; }
            applied.delete(page);
          }
        };
        // Previews of the pages around the reader, drawn small when nothing else is rendering.
        let generating = false;
        let slowPreviews = false;
        let generateTimer: number | undefined;
        const scheduleGeneration = (delay = 1000) => {
          if (!previews.enabled) return;
          window.clearTimeout(generateTimer);
          generateTimer = window.setTimeout(() => { void generateNext(); }, delay);
        };
        const generateNext = async () => {
          const pdf = runtimeRef.current?.pdf;
          if (generating || disposed || !pdf || viewerElementRef.current?.dataset.pinching) return;
          // pdf.js has one worker: previews wait until the pages on screen are sharp.
          const current = viewer.currentPageNumber;
          for (let page = Math.max(1, current - 1); page <= Math.min(pdf.numPages, current + 1); page += 1) {
            const state = (viewer.getPageView(page - 1) as { renderingState?: number } | undefined)?.renderingState;
            if (state === 1 || state === 2) { scheduleGeneration(400); return; }
          }
          // Cheap pages (text) get previews far ahead; heavy scans only next door,
          // since each one occupies the worker that also draws the sharp pages.
          const next = missingNeighbours(viewer.currentPageNumber, pdf.numPages, previews.knownPages, slowPreviews ? 3 : 30)[0];
          if (!next) return;
          generating = true;
          const started = performance.now();
          try { await previews.renderPage(pdf, next, abortController.signal); } catch { /* Skip this page. */ }
          if (performance.now() - started > 900) slowPreviews = true;
          generating = false;
          if (disposed) return;
          syncPreviews();
          scheduleGeneration(120);
        };
        abortController.signal.addEventListener("abort", () => window.clearTimeout(generateTimer));
        let firstRender: () => void = () => undefined;
        const firstRendered = new Promise<void>((resolve) => { firstRender = resolve; });
        eventBus.on("pagerendered", ({ source, pageNumber: renderedPage, cssTransform, error: renderError }: { source?: { canvas?: HTMLCanvasElement }; pageNumber: number; cssTransform?: boolean; error?: unknown }) => {
          if (disposed) return;
          firstRender();
          if (renderedPage === initialPageRef.current && !performance.getEntriesByName("pdf:page-sharp").length) performance.mark("pdf:page-sharp");
          const canvas = source?.canvas;
          if (!renderError && !cssTransform && canvas && previews.enabled && !previews.has(renderedPage)) {
            window.setTimeout(() => { void previews.saveCanvas(renderedPage, canvas).then(syncPreviews); }, 50);
          }
          scheduleGeneration();
        });
        eventBus.on("updateviewarea", syncPreviews);

        eventBus.on("pagechanging", ({ pageNumber: nextPage }: { pageNumber: number }) => {
          if (disposed) return;
          syncPreviews();
          setPageNumber(nextPage);
          reportedPagesRef.current.add(nextPage);
          onPageChangeRef.current(nextPage);
        });
        eventBus.on("scalechanging", ({ scale: nextScale }: { scale: number }) => {
          if (disposed || !Number.isFinite(nextScale)) return;
          setScale(nextScale);
          window.clearTimeout(zoomSaveTimerRef.current);
          zoomSaveTimerRef.current = window.setTimeout(() => onZoomChangeRef.current?.(nextScale), 240);
        });
        eventBus.on("rotationchanging", ({ pagesRotation }: { pagesRotation: number }) => {
          if (!disposed) { setRotation(pagesRotation); onRotationChange?.(pagesRotation); }
        });
        eventBus.on("updatefindmatchescount", ({ matchesCount }: { matchesCount?: Partial<FindStatus> }) => {
          if (!disposed) setFindStatus((current) => ({ ...current, ...matchesCount }));
        });
        eventBus.on("updatefindcontrolstate", ({ state, matchesCount }: { state: number; matchesCount?: Partial<FindStatus> }) => {
          if (!disposed) setFindStatus({ state, current: matchesCount?.current || 0, total: matchesCount?.total || 0 });
        });

        runtimeRef.current = { pdf: null, viewer, eventBus, linkService, findController };
        // Local file URLs (Capacitor file server) are streamed with range requests, so a
        // large PDF opens without first copying the whole file into JS memory.
        const local = dataUrl.startsWith("data:") ? null : await createPdfSource(dataUrl).catch(() => null);
        if (disposed) return;
        const source = dataUrl.startsWith("data:")
          ? { data: dataUrlToUint8Array(dataUrl) }
          : local
            ? { ...local, disableAutoFetch: true, disableStream: true, rangeChunkSize: 1 << 17 }
            : { url: dataUrl, disableAutoFetch: true, disableStream: true, rangeChunkSize: 1 << 18 };
        const loadingTask = pdfjs.getDocument({
          ...source,
          worker,
          isEvalSupported: false,
          enableXfa: true,
          useWorkerFetch: false,
        });
        loadingTaskRef.current = loadingTask;
        loadingTask.onProgress = ({ loaded, total }: { loaded: number; total: number }) => {
          if (!disposed && total > 0) setLoadingProgress(clampPdfValue(Math.round((loaded / total) * 100), 2, 98));
        };
        loadingTask.onPassword = (callback: (value: string) => void, reason: number) => {
          passwordCallbackRef.current = callback;
          setPasswordError(reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD);
          setPassword("");
          setPasswordOpen(true);
        };

        loadedPdf = await loadingTask.promise;
        performance.mark("pdf:document");
        if (disposed) {
          await loadedPdf.destroy();
          return;
        }
        runtimeRef.current = { pdf: loadedPdf, viewer, eventBus, linkService, findController };
        linkService.setDocument(loadedPdf);
        findController.setDocument(loadedPdf);

        eventBus.on("pagesinit", () => {
          if (disposed) return;
          performance.mark("pdf:pagesinit");
          viewer.scrollMode = preferences.layout === "page" ? viewerModule.ScrollMode.PAGE : viewerModule.ScrollMode.VERTICAL;
          viewer.currentScaleValue = initialZoom > 1.02 ? String(clampPdfValue(initialZoom, 0.5, 5)) : "page-width";
          viewer.pagesRotation = initialRotation;
          viewer.currentPageNumber = clampPdfValue(initialPageRef.current, 1, loadedPdf.numPages);
          const openedView = viewer.getPageView(viewer.currentPageNumber - 1) as { viewport?: { width: number }; scale?: number } | undefined;
          const container = viewportRef.current;
          if (openedView?.viewport && openedView.scale && container) {
            previews.rememberFitScale((container.clientWidth - 40) / (openedView.viewport.width / openedView.scale));
          }
          syncPreviews();
          setIsLoading(false);
          scheduleControlsHide(5200);
        });
        viewer.setDocument(loadedPdf);

        const totalPages = loadedPdf.numPages;
        setPageCount(totalPages);
        setLoadingProgress(100);
        onPageCountChangeRef.current(totalPages);
        setFingerprint(loadedPdf.fingerprints?.[0] || "");

        // Outline, labels and metadata wait for the first page: they must not compete with it.
        await Promise.race([firstRendered, new Promise((resolve) => window.setTimeout(resolve, 2500))]);
        if (disposed) return;
        const [rawOutline, labels, documentMetadata] = await Promise.all([
          loadedPdf.getOutline().catch(() => null),
          loadedPdf.getPageLabels().catch(() => null),
          loadedPdf.getMetadata().catch(() => null),
        ]);
        if (disposed) return;
        setOutline(flattenPdfOutline(rawOutline as unknown as PdfOutlineItem[] | null));
        setPageLabels(labels);
        const info = (documentMetadata?.info || {}) as Record<string, unknown>;
        setMetadata({
          title: typeof info.Title === "string" ? info.Title : undefined,
          author: typeof info.Author === "string" ? info.Author : undefined,
          subject: typeof info.Subject === "string" ? info.Subject : undefined,
          creator: typeof info.Creator === "string" ? info.Creator : undefined,
          producer: typeof info.Producer === "string" ? info.Producer : undefined,
        });
      } catch (loadError) {
        if (!disposed) {
          setError(getFriendlyPdfError(loadError));
          setIsLoading(false);
        }
      }
    }

    void loadDocument();
    return () => {
      disposed = true;
      window.clearTimeout(zoomSaveTimerRef.current);
      abortController.abort();
      runtimeRef.current?.viewer?.setDocument?.(null);
      runtimeRef.current?.linkService?.setDocument?.(null);
      runtimeRef.current = null;
      loadingTaskRef.current?.destroy?.();
      loadingTaskRef.current = null;
      loadedPdf?.destroy?.();
    };
    // Preferences are applied separately and must not reload the document.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataUrl, retryToken]);

  useEffect(() => {
    const viewer = runtimeRef.current?.viewer;
    if (!viewer || !pageCount) return;
    if (!layoutInitializedRef.current) {
      layoutInitializedRef.current = true;
      return;
    }
    const anchor = viewportRef.current ? capturePdfAnchor(viewportRef.current) : undefined;
    const preservedScale = viewer.currentScale;
    const preservedPage = anchor?.page || viewer.currentPageNumber;
    viewer.scrollMode = preferences.layout === "page" ? 3 : 0;
    viewer.currentScale = preservedScale;
    viewer.currentPageNumber = preservedPage;
    if (viewportRef.current) restorePdfAnchor(viewportRef.current, anchor);
  }, [pageCount, preferences.layout]);

  useEffect(() => {
    const viewport = viewportRef.current;
    const content = viewerElementRef.current;
    const root = rootRef.current;
    if (!viewport || !content || !root) return;
    let settleTimer: number | undefined;
    root.dataset.zoomSettled = "1";
    const settle = () => {
      window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(() => { root.dataset.zoomSettled = "1"; }, 60);
    };
    return attachPinchZoom({
      viewport,
      content,
      getScale: () => runtimeRef.current?.viewer.currentScale ?? 1,
      onStart: () => { root.dataset.zoomSettled = "0"; },
      commit: (ratio, focus) => {
        const runtime = runtimeRef.current;
        if (!runtime) { settle(); return; }
        const onRendered = () => { runtime.eventBus.off("pagerendered", onRendered); settle(); };
        runtime.eventBus.on("pagerendered", onRendered);
        window.setTimeout(onRendered, 1200);
        const rect = viewport.getBoundingClientRect();
        zoomKeepingAnchor(runtime.viewer, viewport, ratio, { x: rect.left + focus.x, y: rect.top + focus.y });
      },
    });
  }, []);

  useEffect(() => {
    const changed = () => {
      const selected = window.getSelection();
      if (!selected?.rangeCount || !selected.toString().trim()) return;
      const range = selected.getRangeAt(0);
      const element = range.startContainer.parentElement;
      const page = element?.closest<HTMLElement>(".page[data-page-number]");
      if (!page || !viewportRef.current?.contains(page) || !page.contains(range.endContainer)) return;
      const bounds = page.getBoundingClientRect();
      const rects = [...range.getClientRects()].filter(r => r.width > 0 && r.height > 0).map(r => ({ x: Math.max(0, (r.left - bounds.left) / bounds.width), y: Math.max(0, (r.top - bounds.top) / bounds.height), width: Math.min(1, r.width / bounds.width), height: Math.min(1, r.height / bounds.height) }));
      setSelection({ locator: { format: "pdf", page: Number(page.dataset.pageNumber), rotation: runtimeRef.current?.viewer.pagesRotation || 0, rects }, text: selected.toString() });
    };
    document.addEventListener("selectionchange", changed);
    return () => document.removeEventListener("selectionchange", changed);
  }, []);

  useEffect(() => {
    const viewport = viewportRef.current;
    const render = () => {
      if (!viewport) return;
      viewport.querySelectorAll(".lyceum-saved-highlight").forEach(el => el.remove());
      readerData.annotations.filter(a => !a.deletedAt && a.bookId === bookId && a.locator.format === "pdf").forEach(a => {
        if (a.locator.format !== "pdf") return;
        const page = viewport.querySelector<HTMLElement>(`.page[data-page-number="${a.locator.page}"]`);
        for (const sourceRect of a.locator.rects || []) {
          const r = rotateReaderRect(sourceRect, (rotation - (a.locator.rotation || 0) + 360) % 360);
          if (!page) continue;
          const mark = document.createElement("span"); mark.className = "lyceum-saved-highlight";
          Object.assign(mark.style, { position: "absolute", pointerEvents: "none", zIndex: "3", opacity: "0.3", backgroundColor: a.color, left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.width * 100}%`, height: `${r.height * 100}%` });
          page.appendChild(mark);
        }
      });
    };
    render();
    const bus = runtimeRef.current?.eventBus; bus?.on("pagerendered", render);
    return () => bus?.off("pagerendered", render);
  }, [bookId, readerData.annotations, pageCount, rotation]);

  const goToPage = useCallback((page: number) => {
    const viewer = runtimeRef.current?.viewer;
    if (!viewer || pageCount < 1) return;
    const nextPage = clampPdfValue(Math.round(page), 1, pageCount);
    history.jump({ format: "pdf", page: nextPage });
    setPageNumber(nextPage);
    onPageChangeRef.current(nextPage);
    setJumpValue(String(nextPage));
    showControls();
  }, [pageCount, showControls, history]);

  const changeZoom = useCallback((direction: -1 | 1) => {
    const viewer = runtimeRef.current?.viewer;
    if (!viewer) return;
    const factor = direction > 0 ? 1.2 : 1 / 1.2;
    const viewport = viewportRef.current;
    if (viewport) zoomKeepingAnchor(viewer, viewport, clampPdfValue(viewer.currentScale * factor, 0.5, 5) / viewer.currentScale);
    showControls();
  }, [showControls]);

  const fitDocument = useCallback(() => {
    const viewer = runtimeRef.current?.viewer;
    if (!viewer) return;
    viewer.currentScaleValue = preferences.layout === "page" ? "page-fit" : "page-width";
    showControls();
  }, [preferences.layout, showControls]);

  const rotateDocument = useCallback(() => {
    const viewer = runtimeRef.current?.viewer;
    if (!viewer) return;
    viewer.pagesRotation = (viewer.pagesRotation + 90) % 360;
    showControls();
  }, [showControls]);

  const dispatchFind = useCallback((findPrevious = false) => {
    const eventBus = runtimeRef.current?.eventBus;
    const searchQuery = query.trim();
    if (!eventBus || searchQuery.length < 2) return;
    setFindStatus((current) => ({ ...current, state: FIND_PENDING }));
    eventBus.dispatch("find", {
      source: rootRef.current,
      type: "again",
      query: searchQuery,
      caseSensitive: false,
      entireWord: false,
      highlightAll: true,
      findPrevious,
      matchDiacritics: false,
    });
  }, [query]);

  useEffect(() => {
    if (!searchOpen) return;
    if (query.trim().length < 2) {
      runtimeRef.current?.eventBus?.dispatch("findbarclose", { source: rootRef.current });
      setFindStatus({ current: 0, total: 0, state: 0 });
      return;
    }
    const timer = window.setTimeout(() => dispatchFind(false), 320);
    return () => window.clearTimeout(timer);
  }, [dispatchFind, query, searchOpen]);

  const closeSearch = useCallback(() => {
    runtimeRef.current?.eventBus?.dispatch("findbarclose", { source: rootRef.current });
    setSearchOpen(false);
    setFindStatus({ current: 0, total: 0, state: 0 });
    scheduleControlsHide();
  }, [scheduleControlsHide]);

  const toggleBookmark = useCallback(() => {
    if (bookId && annotationsReady && isBookmarked) durableBookmarks.filter(a => a.locator.format === "pdf" && a.locator.page === pageNumber).forEach(a => editAnnotation(a.id, { deletedAt: new Date().toISOString() }));
    if (bookId && annotationsReady && !isBookmarked) addAnnotation(bookId, "bookmark", { format: "pdf", page: pageNumber }, `Página ${pageNumber}`);
    setBookmarks((current) => {
      const next = current.includes(pageNumber)
        ? current.filter((page) => page !== pageNumber)
        : [...current, pageNumber].sort((left, right) => left - right);
      try {
        localStorage.setItem(`lyceum:pdf-reader:bookmarks:${storageId}`, JSON.stringify(next));
      } catch {
        // Keep the in-memory bookmark even if storage is unavailable.
      }
      return next;
    });
    showControls();
  }, [pageNumber, showControls, storageId, bookId, annotationsReady, isBookmarked, addAnnotation, durableBookmarks, editAnnotation]);

  const openOutlineDestination = useCallback((item: FlatPdfOutlineItem) => {
    if (item.url) window.open(item.url, "_blank", "noopener,noreferrer");
    else if (item.dest) void runtimeRef.current?.linkService?.goToDestination(item.dest);
    setNavigationOpen(false);
    scheduleControlsHide();
  }, [scheduleControlsHide]);

  const submitPassword = () => {
    const callback = passwordCallbackRef.current;
    if (!callback || !password) return;
    passwordCallbackRef.current = null;
    setPasswordOpen(false);
    callback(password);
  };

  // Same tap grammar as the EPUB reader: text and the top area toggle the
  // menu too (the text layer used to swallow every tap on a page).
  // The menu reacts on the first tap; a second quick tap undoes it (double tap is reserved for zoom).
  const tapSequencer = useMemo(() => {
    const toggle = () => setControlsVisible((visible) => !visible);
    return createTapSequencer({ onSingle: toggle, onDouble: toggle });
  }, []);
  const handleReaderTap = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (isInteractiveTarget(target)) return;
    if (window.getSelection()?.toString().trim()) return;
    const bounds = rootRef.current?.getBoundingClientRect();
    const action = tapAction(event.clientX - (bounds?.left ?? 0), bounds?.width ?? window.innerWidth, { pagedEdges: preferences.layout === "page" || scale < 1.3 });
    if (action === "toggle") tapSequencer.tap(event.clientX, event.clientY);
    else { tapSequencer.reset(); goToPage(pageNumber + (action === "next" ? 1 : -1)); }
  };

  const closeOverlays = () => {
    if (navigationOpen) setNavigationOpen(false);
    if (settingsOpen) setSettingsOpen(false);
    if (jumpOpen) setJumpOpen(false);
  };

  const themeStyle = useMemo(() => ({
    "--pdf-reader-brightness": String(preferences.brightness / 100),
    "--pdf-reader-contrast": String(contrast / 100),
    "--pdf-reader-crop": `${crop}%`,
  } as React.CSSProperties), [preferences.brightness, contrast, crop]);

  return (
    <div
      ref={rootRef}
      className="lyceum-pdf-reader relative isolate h-full min-h-[100dvh] overflow-hidden"
      data-controls={controlsVisible ? "visible" : "hidden"}
      data-theme={preferences.theme}
      data-page-effects={preferences.theme !== "paper" || preferences.brightness !== 100 || contrast !== 100 ? "on" : "off"}
      data-page-crop={crop > 0 ? "on" : "off"}
      data-testid={pageCount && !isLoading ? "reader-ready" : "reader-loading"}
      style={themeStyle}
      onClick={handleReaderTap}
    >
      <div ref={viewportRef} className="lyceum-pdf-reader__viewport" aria-label={`Leitor de ${documentTitle}`}>
        <div ref={viewerElementRef} className="lyceum-pdf-reader__viewer pdfViewer" />
      </div>

      <ReaderTools onTurn={direction => goToPage(pageNumber + direction)} bookId={bookId} locator={{ format: "pdf", page: pageNumber }} selection={selection} clearSelection={() => { setSelection(undefined); window.getSelection()?.removeAllRanges(); }} history={history} navigate={l => { if (l.format === "pdf" && runtimeRef.current) runtimeRef.current.viewer.currentPageNumber = l.page; }} getText={async () => { const page = await runtimeRef.current?.pdf?.getPage(pageNumber); const text = await page?.getTextContent(); return text?.items.map(item => "str" in item ? item.str : "").join(" ") || ""; }} />
      {isLoading && !error && openPreviewUrl && (
        <div className="lyceum-pdf-reader__open-preview pointer-events-none absolute inset-0 z-20" aria-hidden="true">
          <img src={openPreviewUrl} alt="" decoding="async" onLoad={() => performance.mark("pdf:preview")} style={openPreviewStyle} />
        </div>
      )}
      {isLoading && !error && !openPreviewUrl && (
        <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-6 bg-background px-8">
          <div className="lyceum-pdf-reader__skeleton-page" />
          <div className="absolute inset-x-0 top-[42%] flex flex-col items-center gap-3">
            <div className="rounded-2xl border border-border bg-surface px-5 py-4 text-center">
              <p className="text-sm font-semibold text-foreground">{t("mobile:pdf.preparingTitle")}</p>
              <p className="mt-1 text-xs text-foreground-muted">{t("mobile:pdf.preparingBody")}</p>
              <div className="lyceum-pdf-reader__loading-track mt-4"><div className="lyceum-pdf-reader__loading-value" style={{ width: `${Math.max(5, loadingProgress)}%` }} /></div>
            </div>
          </div>
        </div>
      )}

      {error && (
        <div className="absolute inset-0 z-50 flex flex-col items-center justify-center bg-surface px-8 text-center">
          <div className="grid h-16 w-16 place-items-center rounded-2xl bg-destructive-muted text-destructive"><FileText size={30} /></div>
          <h2 className="mt-5 text-xl font-semibold text-foreground">{t("mobile:pdf.errorTitle")}</h2>
          <p className="mt-2 max-w-sm text-sm leading-6 text-foreground-muted">{error}</p>
          <div className="mt-7 flex gap-3"><button className="h-11 rounded-xl border border-border px-5 text-sm font-semibold text-foreground" onClick={onClose} type="button">{t("common:actions.back")}</button><button className="h-11 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground" onClick={() => setRetryToken((value) => value + 1)} type="button">{t("common:actions.retry")}</button></div>
        </div>
      )}

      <header className="lyceum-pdf-reader__topbar" onClick={(event) => event.stopPropagation()}>
        <div className="flex h-[58px] items-center gap-1 px-2">
          <button className="lyceum-pdf-reader__icon-button" onClick={onClose} type="button" aria-label={t("mobile:pdf.backToLibraryAriaLabel")}><ArrowLeft size={21} /></button>
          <div className="min-w-0 flex-1 px-2"><p className="truncate text-[15px] font-semibold tracking-[-0.01em] text-foreground">{documentTitle}</p><p className="mt-0.5 truncate text-[11px] text-foreground-muted">{metadata.author || `${fileSize ? t("mobile:pdf.pageCountWithSize", { count: pageCount || "-", size: formatPdfFileSize(fileSize) }) : t("mobile:pdf.pageCountSummary", { count: pageCount || "-" })}`}</p></div>
          <button className="lyceum-pdf-reader__icon-button" aria-pressed={isBookmarked} onClick={toggleBookmark} type="button" aria-label={isBookmarked ? t("mobile:pdf.bookmarkRemoveAriaLabel") : t("mobile:pdf.bookmarkAddAriaLabel")}>{isBookmarked ? <BookmarkCheck size={20} /> : <Bookmark size={20} />}</button>
          {onRegister && <button className="lyceum-pdf-reader__icon-button" onClick={onRegister} type="button" aria-label={t("mobile:pdf.registerReadingAriaLabel")}><NotebookPen size={20} /></button>}
          <button className="lyceum-pdf-reader__icon-button" onClick={() => { setSettingsOpen(true); setControlsVisible(true); }} type="button" aria-label={t("mobile:pdf.moreOptionsAriaLabel")}><MoreHorizontal size={22} /></button>
        </div>
        {searchOpen && (
          <div className="border-t border-border px-3 pb-3 pt-2">
            <div className="flex items-center gap-2 rounded-2xl border border-border bg-surface/[0.07] px-3"><Search size={17} className="shrink-0 text-foreground-muted" /><input autoFocus className="h-11 min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-input-placeholder" placeholder={t("mobile:pdf.searchPlaceholder")} value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") dispatchFind(event.shiftKey); }} />{query && <button className="grid h-8 w-8 place-items-center text-foreground-muted" onClick={() => setQuery("")} type="button" aria-label={t("mobile:pdf.clearSearchAriaLabel")}><X size={16} /></button>}</div>
            <div className="mt-2 flex h-8 items-center justify-between pl-1 text-xs text-foreground-muted"><span>{getFindLabel(findStatus, query)}</span><div className="flex items-center gap-1">{findStatus.state === FIND_PENDING && <Loader2 size={15} className="mr-2 animate-spin" />}<button className="lyceum-pdf-reader__icon-button !h-8 !w-8 !basis-8" disabled={query.trim().length < 2} onClick={() => dispatchFind(true)} type="button" aria-label={t("mobile:pdf.previousResultAriaLabel")}><ChevronLeft size={17} /></button><button className="lyceum-pdf-reader__icon-button !h-8 !w-8 !basis-8" disabled={query.trim().length < 2} onClick={() => dispatchFind(false)} type="button" aria-label={t("mobile:pdf.nextResultAriaLabel")}><ChevronRight size={17} /></button><button className="ml-1 text-xs font-semibold text-primary" onClick={closeSearch} type="button">{t("common:actions.close")}</button></div></div>
          </div>
        )}
      </header>

      <footer className="lyceum-pdf-reader__bottom-bar" onClick={(event) => event.stopPropagation()}>
        <div className="px-3 pb-2 pt-3">
          <div className="flex items-center gap-3"><button className="min-w-[62px] rounded-lg py-1 text-left text-xs font-semibold text-foreground" onClick={() => { setJumpValue(String(pageNumber)); setJumpOpen(true); }} type="button">{currentLabel} <span className="font-normal text-foreground-subtle">/ {pageLabels?.[pageCount - 1] || pageCount || "-"}</span></button><input className="lyceum-pdf-reader__progress flex-1" aria-label={t("mobile:pdf.pagesSliderAriaLabel")} max={Math.max(1, pageCount)} min={1} style={{ "--pdf-progress": `${progress}%` } as React.CSSProperties} type="range" value={pageNumber} onChange={(event) => goToPage(Number(event.target.value))} /><span className="w-9 text-right text-xs tabular-nums text-foreground-muted">{progress}%</span></div>
          <div className="mt-2 flex h-12 items-center justify-around">
            <button className="lyceum-pdf-reader__icon-button" onClick={() => { setNavigationTab(outline.length ? "outline" : "thumbnails"); setNavigationOpen(true); }} type="button" aria-label={t("mobile:pdf.navigationAriaLabel")}><PanelRight size={20} /></button>
            <button className="lyceum-pdf-reader__icon-button" aria-pressed={searchOpen} onClick={() => { if (searchOpen) closeSearch(); else { setSearchOpen(true); setControlsVisible(true); } }} type="button" aria-label={t("mobile:pdf.searchAriaLabel")}><Search size={20} /></button>
            <button className="lyceum-pdf-reader__icon-button" onClick={() => changeZoom(-1)} type="button" aria-label={t("mobile:pdf.zoomOutAriaLabel")}><Minus size={20} /></button>
            <button className="min-w-[58px] rounded-xl px-2 py-2 text-center text-xs font-semibold tabular-nums text-foreground active:bg-surface/10" onClick={fitDocument} type="button" aria-label={t("mobile:pdf.fitPageAriaLabel")}>{Math.round(scale * 100)}%</button>
            <button className="lyceum-pdf-reader__icon-button" onClick={() => changeZoom(1)} type="button" aria-label={t("mobile:pdf.zoomInAriaLabel")}><Plus size={20} /></button>
            <button className="lyceum-pdf-reader__icon-button" onClick={() => { setSettingsOpen(true); setControlsVisible(true); }} type="button" aria-label={t("mobile:pdf.appearanceAriaLabel")}><Settings2 size={20} /></button>
          </div>
        </div>
      </footer>

      <button className="lyceum-pdf-reader__fab" onClick={(event) => { event.stopPropagation(); showControls(); }} type="button" aria-label={t("mobile:pdf.showControlsAriaLabel")}><span className="text-xs font-semibold tabular-nums">{pageNumber}</span></button>

      {(navigationOpen || settingsOpen || jumpOpen) && <button className="lyceum-pdf-reader__scrim" onClick={(event) => { event.stopPropagation(); closeOverlays(); }} type="button" aria-label={t("mobile:pdf.closePanelAriaLabel")} />}

      {navigationOpen && (
        <aside className="lyceum-pdf-reader__sheet" onClick={(event) => event.stopPropagation()} aria-label={t("mobile:pdf.browseTitle")}>
          <div className="flex h-16 items-center gap-2 border-b border-border px-4"><div className="min-w-0 flex-1"><p className="text-base font-semibold">{t("mobile:pdf.browseTitle")}</p><p className="truncate text-xs text-foreground-subtle">{documentTitle}</p></div><button className="lyceum-pdf-reader__icon-button" onClick={() => setNavigationOpen(false)} type="button" aria-label={t("common:actions.close")}><X size={20} /></button></div>
          <div className="grid grid-cols-3 gap-1 border-b border-border p-2">{([ ["outline", t("mobile:pdf.tabOutline"), ListTree], ["thumbnails", t("mobile:pdf.tabThumbnails"), BookOpen], ["bookmarks", t("mobile:pdf.tabBookmarks"), Bookmark] ] as const).map(([id, label, Icon]) => <button key={id} className={`flex h-10 items-center justify-center gap-2 rounded-xl text-xs font-semibold ${navigationTab === id ? "bg-primary-muted text-primary" : "text-foreground-muted"}`} onClick={() => setNavigationTab(id)} type="button"><Icon size={16} />{label}</button>)}</div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
            {navigationTab === "outline" && (outline.length ? <div className="space-y-0.5">{outline.map((item) => <button key={item.id} className="flex min-h-11 w-full items-center rounded-xl py-2 pr-3 text-left text-sm leading-5 text-foreground active:bg-surface/8" style={{ paddingLeft: `${12 + Math.min(item.depth, 4) * 16}px` }} onClick={() => openOutlineDestination(item)} type="button">{item.depth > 0 && <span className="mr-2 h-1 w-1 shrink-0 rounded-full bg-border-strong" />}{item.title || t("mobile:pdf.untitledSection")}</button>)}</div> : <PanelEmpty icon={ListTree} title={t("mobile:pdf.outlineEmptyTitle")} body={t("mobile:pdf.outlineEmptyBody")} />)}
            {navigationTab === "thumbnails" && <PdfThumbnails pdf={runtimeRef.current?.pdf} pageCount={pageCount} currentPage={pageNumber} labels={pageLabels} onPage={page => { goToPage(page); setNavigationOpen(false); }} />}
            {navigationTab === "bookmarks" && (bookmarks.length ? <div className="space-y-2">{bookmarks.map((page) => <button key={page} className={`flex h-14 w-full items-center gap-3 rounded-xl border px-3 text-left ${page === pageNumber ? "border-primary/40 bg-primary-muted" : "border-border bg-surface/[0.03]"}`} onClick={() => { goToPage(page); setNavigationOpen(false); }} type="button"><span className="grid h-8 w-8 place-items-center rounded-lg bg-primary-muted text-primary"><Bookmark size={16} /></span><span className="flex-1 text-sm text-foreground">{t("mobile:pdf.bookmarkPageLabel", { page: pageLabels?.[page - 1] || page })}</span><ChevronRight size={17} className="text-foreground-subtle" /></button>)}</div> : <PanelEmpty icon={Bookmark} title={t("mobile:pdf.bookmarksEmptyTitle")} body={t("mobile:pdf.bookmarksEmptyBody")} />)}
          </div>
        </aside>
      )}

      {settingsOpen && (
        <aside className="lyceum-pdf-reader__sheet lyceum-pdf-reader__sheet--bottom" onClick={(event) => event.stopPropagation()} aria-label={t("mobile:pdf.readerAppearanceAriaLabel")}>
          <div className="lyceum-pdf-reader__sheet-handle" />
          <div className="flex items-center px-5 pb-3 pt-2"><div className="flex-1"><p className="text-lg font-semibold">{t("mobile:pdf.appearanceTitle")}</p><p className="text-xs text-foreground-subtle">{t("mobile:pdf.appearanceSubtitle")}</p></div><button className="lyceum-pdf-reader__icon-button" onClick={() => setSettingsOpen(false)} type="button" aria-label={t("common:actions.close")}><X size={20} /></button></div>
          <div className="overflow-y-auto px-5 pb-6">
            {onLearn && (
              <div className="mb-2 border-b border-border pb-4">
                <ReadingModeSwitch mode="reader" formatLabel="PDF" onChange={(mode) => { if (mode === "learning") { setSettingsOpen(false); onLearn(); } }} />
              </div>
            )}
            <SettingLabel>{t("mobile:pdf.pageAppearanceLabel")}</SettingLabel>
            <div className="grid grid-cols-3 gap-2">{([ ["paper", t("mobile:pdf.themes.paper"), Sun, "bg-[#ffffff] text-[#1f2937]"], ["sepia", t("mobile:pdf.themes.sepia"), BookOpen, "bg-[#e9dfc5] text-[#584b34]"], ["night", t("mobile:pdf.themes.night"), Moon, "bg-[#17212b] text-[#f1f5f9]"] ] as const).map(([id, label, Icon, preview]) => <button key={id} className={`relative rounded-2xl border p-2 text-left ${preferences.theme === id ? "border-primary bg-primary-muted" : "border-border bg-surface/[0.025]"}`} onClick={() => setPreferences((current) => ({ ...current, theme: id as PdfReaderTheme }))} type="button"><span className={`grid h-14 place-items-center rounded-xl ${preview}`}><Icon size={20} /></span><span className="mt-2 flex items-center justify-between px-1 text-xs font-semibold text-foreground">{label}{preferences.theme === id && <Check size={14} className="text-primary" />}</span></button>)}</div>
            <SettingLabel>{t("mobile:pdf.brightnessLabel")}</SettingLabel>
            <div className="flex items-center gap-3 rounded-2xl border border-border bg-surface/[0.025] px-4 py-3"><Moon size={16} className="text-foreground-subtle" /><input className="lyceum-pdf-reader__progress flex-1" min={55} max={100} style={{ "--pdf-progress": `${((preferences.brightness - 55) / 45) * 100}%` } as React.CSSProperties} type="range" value={preferences.brightness} onChange={(event) => setPreferences((current) => ({ ...current, brightness: Number(event.target.value) }))} aria-label={t("mobile:pdf.brightnessAriaLabel")} /><Sun size={17} className="text-foreground" /><span className="w-9 text-right text-xs tabular-nums text-foreground-muted">{preferences.brightness}%</span></div>
            <SettingLabel>{t("mobile:pdf.scannedPdfLabel")}</SettingLabel>
            <label className="block text-sm">{t("mobile:pdf.contrastLabel", { value: contrast })} <input type="range" min="75" max="200" value={contrast} onChange={e => setContrast(Number(e.target.value))} /></label>
            <label className="block text-sm">{t("mobile:pdf.cropLabel", { value: crop })} <input type="range" min="0" max="15" value={crop} onChange={e => setCrop(Number(e.target.value))} /></label>
            <div className="mt-3 flex gap-2">{([["full", "mobile:pdf.columns.full"], ["left", "mobile:pdf.columns.left"], ["right", "mobile:pdf.columns.right"]] as const).map(([value, labelKey]) => <button className="rounded bg-surface-muted p-2 text-xs" aria-pressed={column === value} key={value} onClick={() => {
              setColumn(value);
              const viewer = runtimeRef.current?.viewer, viewport = viewportRef.current;
              if (!viewer || !viewport) return;
              const anchor = capturePdfAnchor(viewport);
              viewer.currentScaleValue = "page-width";
              if (value !== "full") viewer.currentScale *= 2;
              restorePdfAnchor(viewport, anchor);
              viewport.scrollLeft = value === "right" ? viewport.scrollWidth - viewport.clientWidth : 0;
            }}>{t(labelKey)}</button>)}</div>
            <SettingLabel>{t("mobile:pdf.readingFlowLabel")}</SettingLabel>
            <div className="grid grid-cols-2 gap-2"><LayoutButton active={preferences.layout === "continuous"} icon={ListTree} label={t("mobile:pdf.layoutContinuous")} detail={t("mobile:pdf.layoutContinuousDetail")} onClick={() => setPreferences((current) => ({ ...current, layout: "continuous" as PdfReaderLayout }))} /><LayoutButton active={preferences.layout === "page"} icon={FileText} label={t("mobile:pdf.layoutPage")} detail={t("mobile:pdf.layoutPageDetail")} onClick={() => setPreferences((current) => ({ ...current, layout: "page" as PdfReaderLayout }))} /></div>
            <div className="mt-4 grid grid-cols-2 gap-2"><button className="flex h-12 items-center justify-center gap-2 rounded-xl border border-border bg-surface/[0.03] text-sm font-semibold text-foreground" onClick={fitDocument} type="button"><BookOpen size={17} />{t("mobile:pdf.fitPage")}</button><button className="flex h-12 items-center justify-center gap-2 rounded-xl border border-border bg-surface/[0.03] text-sm font-semibold text-foreground" onClick={rotateDocument} type="button"><RotateCw size={17} />{t("mobile:pdf.rotate", { value: rotation })}</button></div>
            {(metadata.subject || metadata.creator || metadata.producer) && <div className="mt-5 rounded-2xl border border-border bg-surface/[0.025] p-4 text-xs leading-5 text-foreground-subtle"><p className="font-semibold text-foreground">{t("mobile:pdf.aboutFile")}</p>{metadata.subject && <p className="mt-2 text-foreground-muted">{metadata.subject}</p>}{metadata.creator && <p className="mt-2">{t("mobile:pdf.createdWith", { creator: metadata.creator })}</p>}{metadata.producer && metadata.producer !== metadata.creator && <p>{t("mobile:pdf.generatedBy", { producer: metadata.producer })}</p>}</div>}
          </div>
        </aside>
      )}

      {jumpOpen && <div className="absolute left-1/2 top-1/2 z-50 w-[min(88vw,330px)] -translate-x-1/2 -translate-y-1/2 rounded-3xl border border-border bg-surface p-5 shadow-2xl" onClick={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-label={t("mobile:pdf.goToPageAriaLabel")}><p className="text-lg font-semibold text-foreground">{t("mobile:pdf.goToPageTitle")}</p><p className="mt-1 text-xs text-foreground-subtle">{t("mobile:pdf.goToPageHint", { count: pageCount })}</p><form className="mt-5" onSubmit={(event) => { event.preventDefault(); goToPage(Number(jumpValue)); setJumpOpen(false); }}><input autoFocus className="h-14 w-full rounded-2xl border border-border bg-surface/[0.06] px-4 text-center text-xl font-semibold tabular-nums text-foreground outline-none focus:border-primary" inputMode="numeric" min={1} max={pageCount} type="number" value={jumpValue} onChange={(event) => setJumpValue(event.target.value)} /><div className="mt-4 grid grid-cols-2 gap-2"><button className="h-11 rounded-xl border border-border text-sm font-semibold text-foreground" onClick={() => setJumpOpen(false)} type="button">{t("common:actions.cancel")}</button><button className="h-11 rounded-xl bg-primary text-sm font-semibold text-primary-foreground" type="submit">{t("mobile:pdf.goToPageTitle")}</button></div></form></div>}

      {passwordOpen && <div className="absolute inset-0 z-[60] grid place-items-center bg-background/95 p-6" onClick={(event) => event.stopPropagation()}><form className="w-full max-w-sm rounded-3xl border border-border bg-surface p-6 shadow-2xl" onSubmit={(event) => { event.preventDefault(); submitPassword(); }}><div className="grid h-12 w-12 place-items-center rounded-2xl bg-primary-muted text-primary"><FileText size={23} /></div><h2 className="mt-5 text-xl font-semibold text-foreground">{t("mobile:pdf.protectedTitle")}</h2><p className="mt-2 text-sm leading-6 text-foreground-muted">{t("mobile:pdf.protectedBody")}</p>{passwordError && <p className="mt-3 text-sm font-medium text-destructive">{t("mobile:pdf.passwordError")}</p>}<input autoFocus className="mt-5 h-12 w-full rounded-2xl border border-border bg-surface/[0.06] px-4 text-foreground outline-none focus:border-primary" placeholder={t("mobile:pdf.passwordPlaceholder")} type="password" value={password} onChange={(event) => setPassword(event.target.value)} /><div className="mt-4 grid grid-cols-2 gap-2"><button className="h-11 rounded-xl border border-border text-sm font-semibold text-foreground" onClick={onClose} type="button">{t("common:actions.cancel")}</button><button className="h-11 rounded-xl bg-primary text-sm font-semibold text-primary-foreground disabled:opacity-40" disabled={!password} type="submit">{t("mobile:pdf.open")}</button></div></form></div>}
    </div>
  );
}

function PanelEmpty({ icon: Icon, title, body }: { icon: typeof Bookmark; title: string; body: string }) {
  return <div className="flex min-h-[50dvh] flex-col items-center justify-center px-7 text-center"><span className="grid h-14 w-14 place-items-center rounded-2xl bg-surface/[0.05] text-foreground-subtle"><Icon size={25} /></span><p className="mt-4 text-sm font-semibold text-foreground">{title}</p><p className="mt-2 text-xs leading-5 text-foreground-subtle">{body}</p></div>;
}

function SettingLabel({ children }: { children: React.ReactNode }) {
  return <p className="mb-2 mt-5 text-[11px] font-semibold uppercase tracking-[0.13em] text-foreground-subtle">{children}</p>;
}

function LayoutButton({ active, icon: Icon, label, detail, onClick }: { active: boolean; icon: typeof FileText; label: string; detail: string; onClick: () => void }) {
  return <button className={`flex min-h-16 items-center gap-3 rounded-2xl border px-3 text-left ${active ? "border-primary bg-primary-muted" : "border-border bg-surface/[0.025]"}`} onClick={onClick} type="button"><span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${active ? "bg-primary-muted text-primary" : "bg-surface/[0.05] text-foreground-muted"}`}><Icon size={17} /></span><span><span className="block text-xs font-semibold text-foreground">{label}</span><span className="mt-0.5 block text-[10px] text-foreground-subtle">{detail}</span></span></button>;
}
