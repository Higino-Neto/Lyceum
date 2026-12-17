import PdfThumbnails from "./PdfThumbnails";
import { translate, useTranslation } from "../i18n";

import { rotateReaderRect } from "./readerModel";
import { ReaderTools, useReaderHistory } from "./ReaderTools";
import { ReaderDisplayControls } from "./ReaderDisplayControls";
import { BACK_EVENT } from "./useBackNavigation";
import { useReaderData } from "./ReaderData";
import type { ReaderAnnotation } from "./readerModel";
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
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist";
import { loadPdfJs, sharedPdfWorker } from "./reader/pdf/sharedPdfWorker";
import { createPdfSource } from "./reader/pdf/rangeTransport";
import { createTapSequencer } from "./reader/tapSequence";
import { ReadingModeSwitch } from "./ReadingModeSwitch";
import "pdfjs-dist/web/pdf_viewer.css";
import "./PdfPane.css";
import { isInteractiveTarget, tapAction } from "./reader/tapZones";
import { PdfSurface } from "./reader/pdf/surface/PdfSurface";
import { PdfPageLayers, type PdfLinkTarget } from "./reader/pdf/surface/pdfLayers";
import { PdfTextSelection, type PdfSelection } from "./reader/pdf/surface/pdfSelection";
import { PdfSelectionBar } from "./PdfSelectionBar";
import { openNativePages, openPdfJsPages, rememberedPreviewUrl, supportsNativePdf, type PageImageSource } from "./reader/pdf/surface/pageImages";
import { findInText, normalizeQuery } from "./reader/pdf/surface/pdfText";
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

interface SearchHit { page: number; start: number; end: number }

const PREFERENCES_KEY = "lyceum:pdf-reader:preferences:v2";
const FIND_FOUND = 0;
const FIND_NOT_FOUND = 1;
const FIND_PENDING = 3;
const FIND_IDLE = -1;

function dataUrlToUint8Array(dataUrl: string) {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) throw new Error(translate("mobile:pdf.storedFileInvalid"));
  const metadata = dataUrl.slice(0, comma);
  const payload = dataUrl.slice(comma + 1);
  if (!metadata.includes(";base64")) return new TextEncoder().encode(decodeURIComponent(payload));
  const binary = atob(payload);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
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
  if (status.state === FIND_PENDING && status.total === 0) return translate("mobile:pdf.findSearching");
  if (status.state === FIND_IDLE) return translate("mobile:pdf.findPreparing");
  if (status.state === FIND_NOT_FOUND || status.total === 0) return translate("mobile:pdf.findNone");
  return translate("mobile:pdf.findProgress", { current: status.current, total: status.total });
}

/** Saved zooms from the previous reader were absolute pdf.js scales; anything at or below the page width opens at the width. */
function initialSurfaceZoom(zoom: number | undefined) {
  return zoom && zoom > 1.02 ? clampPdfValue(zoom, 1, 8) : 1;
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
  const surfaceRef = useRef<PdfSurface | null>(null);
  const layersRef = useRef<PdfPageLayers | null>(null);
  const pdfRef = useRef<PDFDocumentProxy | null>(null);
  const loadingTaskRef = useRef<PDFDocumentLoadingTask | null>(null);
  const controlsTimerRef = useRef<number | undefined>(undefined);
  const passwordCallbackRef = useRef<((password: string) => void) | null>(null);
  const initialPageRef = useRef(Math.max(1, currentPage || 1));
  const onPageChangeRef = useRef(onPageChange);
  const onPageCountChangeRef = useRef(onPageCountChange);
  const onZoomChangeRef = useRef(onZoomChange);
  const onRotationChangeRef = useRef(onRotationChange);

  const [pageCount, setPageCount] = useState(0);
  const [pageNumber, setPageNumber] = useState(Math.max(1, currentPage || 1));
  const [pageLabels, setPageLabels] = useState<string[] | null>(null);
  const [scale, setScale] = useState(initialSurfaceZoom(initialZoom));
  const [rotation, setRotation] = useState(initialRotation);
  const [selection, setSelection] = useState<PdfSelection | null>(null);
  const textSelectionRef = useRef<PdfTextSelection | null>(null);
  const [crop, setCrop] = useState(0);
  const [column, setColumn] = useState<"full" | "left" | "right">("full");
  const [contrast, setContrast] = useState(100);
  const { data: readerData, ready: annotationsReady, add: addAnnotation, edit: editAnnotation } = useReaderData();
  const goToLocatorPage = useCallback((page: number) => surfaceRef.current?.goToPage(page), []);
  const history = useReaderHistory({ format: "pdf", page: pageNumber }, (l) => { if (l.format === "pdf") goToLocatorPage(l.page); });
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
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
  const [findStatus, setFindStatus] = useState<FindStatus>({ current: 0, total: 0, state: FIND_IDLE });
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
  const [mountTick, setMountTick] = useState(0);
  const searchHitsRef = useRef<SearchHit[]>([]);
  // The saved page's stored preview, shown the instant the book opens (continuous flow at the page width only, where its place is known).
  const [instantPreview] = useState(() => (initialSurfaceZoom(initialZoom) === 1 && readPreferences().layout !== "page" ? rememberedPreviewUrl(bookId, Math.max(1, currentPage || 1), initialRotation) : null));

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
    onRotationChangeRef.current = onRotationChange;
  }, [onPageChange, onPageCountChange, onZoomChange, onRotationChange]);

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

  // Only jumps requested from outside move the view. Pages the surface itself
  // reported come back here late through the parent's state and must not pull
  // the document back to an older page.
  const reportedPagesRef = useRef(new Set<number>());
  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface || !pageCount) return;
    if (reportedPagesRef.current.has(currentPage)) return;
    const nextPage = clampPdfValue(currentPage || 1, 1, pageCount);
    if (Math.abs(nextPage - surface.currentPage) > 1) surface.goToPage(nextPage);
  }, [currentPage, pageCount]);

  const followLink = useCallback((target: PdfLinkTarget) => {
    if ("url" in target) {
      window.open(target.url, "_blank", "noopener,noreferrer");
      return;
    }
    history.jump({ format: "pdf", page: target.page });
    surfaceRef.current?.goToPage(target.page, target.offset);
  }, [history]);
  const followLinkRef = useRef(followLink);
  useEffect(() => { followLinkRef.current = followLink; }, [followLink]);

  useEffect(() => {
    let disposed = false;
    let source: PageImageSource | null = null;
    const viewport = viewportRef.current;
    if (!dataUrl || !viewport) return;

    performance.mark("pdf:load-start");
    setIsLoading(true);
    setLoadingProgress(0);
    setError(null);
    setPageCount(0);
    setOutline([]);
    setMetadata({});
    setPageLabels(null);
    setPdfDoc(null);
    setFindStatus({ current: 0, total: 0, state: FIND_IDLE });

    const startSurface = (pages: PageImageSource) => {
      if (disposed) { pages.close(); return; }
      performance.mark("pdf:pages-open");
      source = pages;
      const surface = new PdfSurface({
        viewport,
        source: pages,
        mode: preferences.layout === "page" ? "paged" : "continuous",
        rotation: initialRotation,
        crop: 0,
        initialPage: clampPdfValue(initialPageRef.current, 1, pages.pageCount),
        initialZoom: initialSurfaceZoom(initialZoom),
        onPageChange: (page) => {
          setPageNumber(page);
          reportedPagesRef.current.add(page);
          onPageChangeRef.current(page);
        },
        onZoomChange: (zoom) => {
          setScale(zoom);
          onZoomChangeRef.current?.(zoom);
        },
        onPageMount: (page, _element, layers) => {
          const surfaceNow = surfaceRef.current;
          layersRef.current?.request(page, layers, surfaceNow?.baseWidth(page) || viewport.clientWidth);
          setMountTick((tick) => tick + 1);
        },
        onPageUnmount: (page) => layersRef.current?.forget(page),
        onGestureStart: () => tapSequencer.reset(),
        onFirstImage: () => { if (!disposed) setIsLoading(false); },
      });
      surfaceRef.current = surface;
      setPageCount(pages.pageCount);
      onPageCountChangeRef.current(pages.pageCount);
      scheduleControlsHide(5200);
    };

    async function loadPdfJsDocument() {
      // pdf_viewer.mjs reads globalThis.pdfjsLib while it is evaluated, so the core loads first.
      const pdfjs = await loadPdfJs();
      const worker = await sharedPdfWorker();
      if (disposed) return null;
      const local = dataUrl!.startsWith("data:") ? null : await createPdfSource(dataUrl!).catch(() => null);
      if (disposed) return null;
      const input = dataUrl!.startsWith("data:")
        ? { data: dataUrlToUint8Array(dataUrl!) }
        : local
          ? { ...local, disableAutoFetch: true, disableStream: true, rangeChunkSize: 1 << 17 }
          : { url: dataUrl!, disableAutoFetch: true, disableStream: true, rangeChunkSize: 1 << 18 };
      const loadingTask = pdfjs.getDocument({ ...input, worker, isEvalSupported: false, enableXfa: false, useWorkerFetch: false });
      loadingTaskRef.current = loadingTask;
      loadingTask.onProgress = ({ loaded, total }: { loaded: number; total: number }) => {
        if (!disposed && total > 0) setLoadingProgress(clampPdfValue(Math.round((loaded / total) * 100), 2, 98));
      };
      loadingTask.onPassword = (callback: (value: string) => void, reason: number) => {
        passwordCallbackRef.current = callback;
        setPasswordError(reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD);
        setPassword("");
        setPasswordOpen(true);
        setIsLoading(false);
      };
      const pdf = await loadingTask.promise;
      if (disposed) { void pdf.destroy(); return null; }
      pdfRef.current = pdf;
      layersRef.current = new PdfPageLayers(pdfjs, pdf, {
        rotation: () => surfaceRef.current?.pageRotation ?? 0,
        busy: () => surfaceRef.current?.busy ?? false,
        onLink: (target) => followLinkRef.current(target),
        baseWidth: (page) => surfaceRef.current?.baseWidth(page) ?? 0,
        onBuilt: (page) => textSelectionRef.current?.pageBuilt(page),
      });
      setPdfDoc(pdf);
      setFingerprint(pdf.fingerprints?.[0] || "");
      return pdf;
    }

    async function loadDocument() {
      try {
        let nativeOpened = false;
        if (supportsNativePdf() && !dataUrl!.startsWith("data:")) {
          try {
            startSurface(await openNativePages(dataUrl!, bookId));
            nativeOpened = true;
          } catch {
            // Protected or unusual files fall back to pdf.js below.
          }
        }
        if (disposed) return;
        // The text, links, outline and search come from pdf.js. With native
        // pages it loads after the first page is on screen and never delays it.
        if (nativeOpened) await new Promise((resolve) => window.setTimeout(resolve, 350));
        if (disposed) return;
        const pdf = await loadPdfJsDocument();
        if (!pdf || disposed) return;
        if (!nativeOpened) startSurface(await openPdfJsPages(pdf));
        // Layers for the pages already on screen.
        const surface = surfaceRef.current;
        if (surface) {
          for (const page of surface.mountedPages()) {
            const layers = surface.pageElement(page)?.querySelector<HTMLElement>(".lyceum-pdf-layers");
            if (layers) layersRef.current?.request(page, layers, surface.baseWidth(page));
          }
        }
        const [rawOutline, labels, documentMetadata] = await Promise.all([
          pdf.getOutline().catch(() => null),
          pdf.getPageLabels().catch(() => null),
          pdf.getMetadata().catch(() => null),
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
        if (!disposed && !surfaceRef.current) {
          setError(getFriendlyPdfError(loadError));
          setIsLoading(false);
        }
      }
    }

    void loadDocument();
    return () => {
      disposed = true;
      surfaceRef.current?.destroy();
      surfaceRef.current = null;
      layersRef.current?.dispose();
      layersRef.current = null;
      source?.close();
      loadingTaskRef.current?.destroy?.();
      loadingTaskRef.current = null;
      void pdfRef.current?.destroy?.();
      pdfRef.current = null;
    };
    // Preferences are applied separately and must not reload the document.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataUrl, retryToken]);

  useEffect(() => {
    surfaceRef.current?.setMode(preferences.layout === "page" ? "paged" : "continuous");
  }, [preferences.layout, pageCount]);

  useEffect(() => {
    surfaceRef.current?.setCrop(crop / 100);
  }, [crop, pageCount]);

  useEffect(() => {
    if (!viewportRef.current || !pageCount) return;
    const textSelection = new PdfTextSelection(viewportRef.current, () => surfaceRef.current, setSelection);
    textSelectionRef.current = textSelection;
    return () => { textSelection.destroy(); textSelectionRef.current = null; setSelection(null); };
  }, [pageCount]);
  const clearSelection = useCallback(() => textSelectionRef.current?.clear(), []);
  const hasSelection = selection !== null;
  // Android back lets go of the selection before it closes the book.
  useEffect(() => {
    if (!hasSelection) return;
    const onBack = (event: Event) => { event.preventDefault(); clearSelection(); };
    window.addEventListener(BACK_EVENT, onBack);
    return () => window.removeEventListener(BACK_EVENT, onBack);
  }, [clearSelection, hasSelection]);

  // Saved highlights on the pages on screen (re-applied as pages mount).
  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    const annotations = readerData.annotations.filter(a => !a.deletedAt && a.bookId === bookId && a.locator.format === "pdf");
    for (const page of surface.mountedPages()) {
      const element = surface.pageElement(page);
      if (!element) continue;
      element.querySelectorAll(".lyceum-saved-highlight").forEach(el => el.remove());
      for (const annotation of annotations) {
        if (annotation.locator.format !== "pdf" || annotation.locator.page !== page) continue;
        for (const sourceRect of annotation.locator.rects || []) {
          const r = rotateReaderRect(sourceRect, (rotation - (annotation.locator.rotation || 0) + 360) % 360);
          const mark = document.createElement("span");
          mark.className = "lyceum-saved-highlight";
          Object.assign(mark.style, { left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.width * 100}%`, height: `${r.height * 100}%`, backgroundColor: annotation.color });
          element.appendChild(mark);
        }
      }
    }
  }, [bookId, readerData.annotations, pageCount, rotation, mountTick]);

  const goToPage = useCallback((page: number) => {
    const surface = surfaceRef.current;
    if (!surface || pageCount < 1) return;
    const nextPage = clampPdfValue(Math.round(page), 1, pageCount);
    history.jump({ format: "pdf", page: nextPage });
    surface.goToPage(nextPage);
    setPageNumber(nextPage);
    onPageChangeRef.current(nextPage);
    setJumpValue(String(nextPage));
    showControls();
  }, [pageCount, showControls, history]);

  const changeZoom = useCallback((direction: -1 | 1) => {
    const surface = surfaceRef.current;
    if (!surface) return;
    surface.zoomTo(surface.zoom * (direction > 0 ? 1.25 : 0.8));
    showControls();
  }, [showControls]);

  const fitDocument = useCallback(() => {
    surfaceRef.current?.fit();
    setColumn("full");
    showControls();
  }, [showControls]);

  const rotateDocument = useCallback(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    const next = (surface.pageRotation + 90) % 360;
    clearSelection();
    layersRef.current?.reset();
    surface.setRotation(next);
    setRotation(next);
    onRotationChangeRef.current?.(next);
    showControls();
  }, [clearSelection, showControls]);

  // Search: every page's text is scanned in the background (accents and case
  // ignored); results show as they are found.
  const [searchIndex, setSearchIndex] = useState(0);
  useEffect(() => {
    const layers = layersRef.current;
    const searchQuery = normalizeQuery(query);
    if (!searchOpen || searchQuery.length < 2 || !layers || !pdfDoc) {
      searchHitsRef.current = [];
      layers?.setHighlight(null);
      setFindStatus({ current: 0, total: 0, state: FIND_IDLE });
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const hits: SearchHit[] = [];
      searchHitsRef.current = hits;
      setFindStatus({ current: 0, total: 0, state: FIND_PENDING });
      const start = surfaceRef.current?.currentPage || 1;
      let shownFirst = false;
      for (let step = 0; step < pdfDoc.numPages && !cancelled; step += 1) {
        const page = ((start - 1 + step) % pdfDoc.numPages) + 1;
        const normalized = await layers.normalizedText(page).catch(() => null);
        if (cancelled) return;
        if (!normalized) continue;
        for (const [from, to] of findInText(normalized.text, searchQuery)) hits.push({ page, start: from, end: to });
        if (!shownFirst && hits.length) {
          shownFirst = true;
          setSearchIndex(0);
        }
        if (step % 8 === 7 || step === pdfDoc.numPages - 1) setFindStatus({ current: hits.length ? 1 : 0, total: hits.length, state: FIND_PENDING });
      }
      if (cancelled) return;
      hits.sort((a, b) => a.page - b.page || a.start - b.start);
      const firstAfter = Math.max(0, hits.findIndex((hit) => hit.page >= start));
      setSearchIndex(firstAfter);
      setFindStatus({ current: hits.length ? firstAfter + 1 : 0, total: hits.length, state: hits.length ? FIND_FOUND : FIND_NOT_FOUND });
    }, 280);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [query, searchOpen, pdfDoc]);

  // The selected result: go to its page and mark the matches there.
  useEffect(() => {
    const hits = searchHitsRef.current;
    const hit = hits[searchIndex];
    if (!searchOpen || !hit) return;
    const samePage = hits.filter((other) => other.page === hit.page);
    layersRef.current?.setHighlight({ page: hit.page, ranges: samePage.map((other) => [other.start, other.end]), current: samePage.indexOf(hit) });
    if (surfaceRef.current && surfaceRef.current.currentPage !== hit.page) surfaceRef.current.goToPage(hit.page);
  }, [searchIndex, searchOpen, findStatus.total]);

  const dispatchFind = useCallback((findPrevious = false) => {
    const total = searchHitsRef.current.length;
    if (!total) return;
    setSearchIndex((index) => {
      const next = (index + (findPrevious ? -1 : 1) + total) % total;
      setFindStatus((status) => ({ ...status, current: next + 1, total }));
      return next;
    });
  }, []);

  const closeSearch = useCallback(() => {
    layersRef.current?.setHighlight(null);
    searchHitsRef.current = [];
    setSearchOpen(false);
    setFindStatus({ current: 0, total: 0, state: FIND_IDLE });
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
    else if (item.dest) {
      void layersRef.current?.resolveDestination(item.dest).then((target) => {
        if (!target) return;
        history.jump({ format: "pdf", page: target.page });
        surfaceRef.current?.goToPage(target.page, target.offset);
      });
    }
    setNavigationOpen(false);
    scheduleControlsHide();
  }, [scheduleControlsHide, history]);

  const submitPassword = () => {
    const callback = passwordCallbackRef.current;
    if (!callback || !password) return;
    passwordCallbackRef.current = null;
    setPasswordOpen(false);
    setIsLoading(true);
    callback(password);
  };

  // Same tap grammar as the EPUB reader: a tap anywhere shows or hides the
  // menu, at once. Only the paged flow turns pages from the screen edges.
  // A second quick tap undoes the first (double tap is reserved for zoom).
  const tapSequencer = useMemo(() => {
    const toggle = () => setControlsVisible((visible) => !visible);
    return createTapSequencer({ onSingle: toggle, onDouble: toggle });
  }, []);
  const handleReaderTap = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (isInteractiveTarget(target)) return;
    const textSelection = textSelectionRef.current;
    if (textSelection?.justEnded) return;
    if (textSelection?.active) { textSelection.clear(); return; }
    const bounds = rootRef.current?.getBoundingClientRect();
    const action = tapAction(event.clientX - (bounds?.left ?? 0), bounds?.width ?? window.innerWidth, { pagedEdges: preferences.layout === "page" });
    if (action === "toggle") tapSequencer.tap(event.clientX, event.clientY);
    else {
      tapSequencer.reset();
      surfaceRef.current?.turn(action === "next" ? 1 : -1);
    }
  };

  const closeOverlays = () => {
    if (navigationOpen) setNavigationOpen(false);
    if (settingsOpen) setSettingsOpen(false);
    if (jumpOpen) setJumpOpen(false);
  };

  const themeStyle = useMemo(() => ({
    "--pdf-reader-contrast": String(contrast / 100),
  } as React.CSSProperties), [contrast]);

  return (
    <div
      ref={rootRef}
      className="lyceum-pdf-reader relative isolate h-full min-h-[100dvh] overflow-hidden"
      data-controls={controlsVisible ? "visible" : "hidden"}
      data-theme={preferences.theme}
      data-page-effects={preferences.theme !== "paper" || contrast !== 100 ? "on" : "off"}
      data-testid={pageCount && !isLoading ? "reader-ready" : "reader-loading"}
      style={themeStyle}
      onClick={handleReaderTap}
    >
      <div ref={viewportRef} className="lyceum-pdf-reader__viewport" aria-label={`Leitor de ${documentTitle}`} />

      <ReaderTools onTurn={direction => goToPage(pageNumber + direction)} bookId={bookId} locator={{ format: "pdf", page: pageNumber }} history={history} navigate={l => { if (l.format === "pdf") surfaceRef.current?.goToPage(l.page); }} getText={async () => { const page = await pdfRef.current?.getPage(pageNumber); const text = await page?.getTextContent(); return text?.items.map(item => "str" in item ? item.str : "").join(" ") || ""; }} />
      {selection && (
        <PdfSelectionBar
          text={selection.text}
          highlights={overlappingHighlights(readerData.annotations, bookId, selection)}
          onHighlight={bookId && annotationsReady ? (color) => {
            addAnnotation(bookId, "highlight", { format: "pdf", page: selection.page, rotation: selection.rotation, rects: selection.rects }, selection.text, "", color);
            clearSelection();
          } : undefined}
          onRemove={(ids) => { const deletedAt = new Date().toISOString(); ids.forEach((id) => editAnnotation(id, { deletedAt })); clearSelection(); }}
          onClose={clearSelection}
        />
      )}
      {isLoading && !error && instantPreview && (
        <div className="lyceum-pdf-reader__open-preview pointer-events-none absolute inset-0 z-20" aria-hidden="true">
          <img src={instantPreview} alt="" decoding="async" />
        </div>
      )}
      {isLoading && !error && !instantPreview && (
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


      {(navigationOpen || settingsOpen || jumpOpen) && <button className="lyceum-pdf-reader__scrim" onClick={(event) => { event.stopPropagation(); closeOverlays(); }} type="button" aria-label={t("mobile:pdf.closePanelAriaLabel")} />}

      {navigationOpen && (
        <aside className="lyceum-pdf-reader__sheet" onClick={(event) => event.stopPropagation()} aria-label={t("mobile:pdf.browseTitle")}>
          <div className="flex h-16 items-center gap-2 border-b border-border px-4"><div className="min-w-0 flex-1"><p className="text-base font-semibold">{t("mobile:pdf.browseTitle")}</p><p className="truncate text-xs text-foreground-subtle">{documentTitle}</p></div><button className="lyceum-pdf-reader__icon-button" onClick={() => setNavigationOpen(false)} type="button" aria-label={t("common:actions.close")}><X size={20} /></button></div>
          <div className="grid grid-cols-3 gap-1 border-b border-border p-2">{([ ["outline", t("mobile:pdf.tabOutline"), ListTree], ["thumbnails", t("mobile:pdf.tabThumbnails"), BookOpen], ["bookmarks", t("mobile:pdf.tabBookmarks"), Bookmark] ] as const).map(([id, label, Icon]) => <button key={id} className={`flex h-10 items-center justify-center gap-2 rounded-xl text-xs font-semibold ${navigationTab === id ? "bg-primary-muted text-primary" : "text-foreground-muted"}`} onClick={() => setNavigationTab(id)} type="button"><Icon size={16} />{label}</button>)}</div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
            {navigationTab === "outline" && (outline.length ? <div className="space-y-0.5">{outline.map((item) => <button key={item.id} className="flex min-h-11 w-full items-center rounded-xl py-2 pr-3 text-left text-sm leading-5 text-foreground active:bg-surface/8" style={{ paddingLeft: `${12 + Math.min(item.depth, 4) * 16}px` }} onClick={() => openOutlineDestination(item)} type="button">{item.depth > 0 && <span className="mr-2 h-1 w-1 shrink-0 rounded-full bg-border-strong" />}{item.title || t("mobile:pdf.untitledSection")}</button>)}</div> : <PanelEmpty icon={ListTree} title={t("mobile:pdf.outlineEmptyTitle")} body={t("mobile:pdf.outlineEmptyBody")} />)}
            {navigationTab === "thumbnails" && <PdfThumbnails pdf={pdfDoc} pageCount={pageCount} currentPage={pageNumber} labels={pageLabels} onPage={page => { goToPage(page); setNavigationOpen(false); }} />}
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
            <ReaderDisplayControls eink={preferences.theme === "eink"} onEink={(eink) => setPreferences((current) => ({ ...current, theme: eink ? "eink" : "paper" }))} />
            <SettingLabel>{t("mobile:pdf.scannedPdfLabel")}</SettingLabel>
            <label className="block text-sm">{t("mobile:pdf.contrastLabel", { value: contrast })} <input type="range" min="75" max="200" value={contrast} onChange={e => setContrast(Number(e.target.value))} /></label>
            <label className="block text-sm">{t("mobile:pdf.cropLabel", { value: crop })} <input type="range" min="0" max="15" value={crop} onChange={e => setCrop(Number(e.target.value))} /></label>
            <div className="mt-3 flex gap-2">{([["full", "mobile:pdf.columns.full"], ["left", "mobile:pdf.columns.left"], ["right", "mobile:pdf.columns.right"]] as const).map(([value, labelKey]) => <button className="rounded bg-surface-muted p-2 text-xs" aria-pressed={column === value} key={value} onClick={() => {
              setColumn(value);
              surfaceRef.current?.showColumn(value);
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

/** Ids of the saved highlights the selection touches. */
function overlappingHighlights(annotations: ReaderAnnotation[], bookId: string | undefined, selection: PdfSelection) {
  return annotations.filter((annotation) => {
    const { locator } = annotation;
    if (annotation.deletedAt || annotation.bookId !== bookId || annotation.type !== "highlight" || locator.format !== "pdf" || locator.page !== selection.page) return false;
    return (locator.rects || []).some((rect) => {
      const saved = rotateReaderRect(rect, (selection.rotation - (locator.rotation || 0) + 360) % 360);
      return selection.rects.some((box) => saved.x < box.x + box.width && box.x < saved.x + saved.width && saved.y < box.y + box.height && box.y < saved.y + saved.height);
    });
  }).map((annotation) => annotation.id);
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
