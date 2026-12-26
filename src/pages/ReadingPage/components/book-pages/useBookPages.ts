import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  normalizePageLook,
  paperColors,
  sameLook,
  type PageLook,
  type PageSpot,
  type SetPages,
} from "../../../../core/page-reader/look";
import {
  CMD_SET_LOOK_STATE,
  CMD_SHOW_SPOT,
  CMD_SWAP_PAGES,
  EVT_BAR_STATE,
  EVT_DOCUMENT_READY,
  EVT_PAGES_SWAPPED,
  EVT_READING_SPOT,
  EVT_STATE_CHANGED,
  type PdfSpot,
  type PdfViewerEvent,
} from "../pdf-reader/pdfBridgeProtocol";
import { defaultPageLook, loadBookPlace, loadPageLook, saveBookPlace, savePageLook } from "./pageReaderStorage";

type Post = (type: string, payload?: Record<string, unknown>) => void;

/** What the PDF viewer needs to show pages that are set again for each look. */
export interface BookPagesMode {
  /** Pages to load when the viewer starts (or starts again). */
  currentUrl: () => string;
  /** Pages on screen now; changes after each swap. */
  shownUrl: string;
  /** Page of a printed edition for a 1-based page, the same in every look. */
  printedPage: (page: number) => number;
  printedTotal: number;
  /** Where places of the text are in the pages on screen; null when they are changing. */
  findSpots: (places: string[]) => Promise<PageSpot[] | null>;
  /** The place in the text of a line on screen. */
  findPlace: (spot: PdfSpot) => Promise<string | null>;
  /** The PDF with the pages on screen; `plain`, on white paper. */
  file: (plain?: boolean) => Promise<string | null>;
  /** Sets the pages again when those of the viewer did not load; false when that is of no use. */
  recover: () => Promise<boolean>;
  connect: (post: Post) => void;
  handleEvent: (event: PdfViewerEvent) => void;
}

const SAVE_DELAY_MS = 400;

const toViewer = (spot: SetPages["spot"]): PdfSpot => ({ page: spot.page + 1, top: spot.top, bottom: spot.bottom });

export function useBookPages(fileHash: string, filePath: string | undefined, onFailure: () => void) {
  const [look, setLook] = useState(() => loadPageLook(fileHash));
  const [shown, setShown] = useState<SetPages | null>(null);
  /** The pages on screen are not yet those of the look. */
  const [changing, setChanging] = useState(false);
  // A renamed file is still the same book, already open.
  const filePathRef = useRef(filePath);
  filePathRef.current = filePath;
  const lookRef = useRef(look);
  const latest = useRef<SetPages | null>(null);
  const shownUrl = useRef("");
  const post = useRef<Post>(() => undefined);
  const documentReady = useRef(false);
  const mounted = useRef(false);
  const requests = useRef(0);
  const swapFailures = useRef(0);
  /** Looks asked for and not answered yet. */
  const setting = useRef(0);
  // The line being read. Its place in the text is what survives a new look, and
  // it stays the same through any number of looks until the reader moves on.
  const place = useRef<Promise<string>>(Promise.resolve("0:0"));
  const lastPlace = useRef("0:0");
  const spot = useRef<PdfSpot | null>(null);
  const scale = useRef<number | undefined>(undefined);
  /** Null once the reader zooms by hand; absent until the viewer says. */
  const fit = useRef<"width" | "page" | null>(null);
  /** Page of the printed book, once the reader is where it was left. */
  const progress = useRef<number | null>(null);
  const saveTimer = useRef(0);
  const failure = useRef(onFailure);
  failure.current = onFailure;

  const save = useCallback(() => {
    window.clearTimeout(saveTimer.current);
    if (!latest.current) return;
    saveBookPlace(fileHash, { place: lastPlace.current, scale: scale.current, fit: fit.current ?? undefined });
    if (progress.current !== null) void window.api.savePageProgress(fileHash, progress.current);
  }, [fileHash]);
  const scheduleSave = useCallback(() => {
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(save, SAVE_DELAY_MS);
  }, [save]);

  const swapTo = useCallback((pages: SetPages) => {
    post.current(CMD_SWAP_PAGES, {
      url: pages.url,
      spot: toViewer(pages.spot),
      from: spot.current,
      paper: paperColors(lookRef.current.paper).paper,
      pictures: pages.pictures,
    });
    spot.current = toViewer(pages.spot);
  }, []);

  useEffect(() => {
    mounted.current = true;
    documentReady.current = false;
    const saved = loadBookPlace(fileHash);
    scale.current = saved.scale;
    fit.current = saved.fit ?? null;
    progress.current = null;
    lastPlace.current = saved.place ?? "0:0";
    place.current = Promise.resolve(lastPlace.current);
    requests.current += 1;
    const mine = requests.current;
    let current = true;
    void window.api.openPageBook(fileHash, filePathRef.current, lookRef.current, saved.place).then((result) => {
      if (!current || (result.success && !result.data)) return;
      if (result.success === false) {
        console.warn("[page-reader] the book did not open as pages:", result.error);
        failure.current();
        return;
      }
      if (mine !== requests.current) return;
      latest.current = result.data;
      spot.current = toViewer(result.data!.spot);
      if (saved.place === null) {
        // Where the EPUB reader left it.
        lastPlace.current = result.data!.place;
        place.current = Promise.resolve(lastPlace.current);
      }
      shownUrl.current = result.data!.url;
      setShown(result.data);
    });
    window.addEventListener("beforeunload", save);
    return () => {
      current = false;
      mounted.current = false;
      window.removeEventListener("beforeunload", save);
      save();
      latest.current = null;
      void window.api.closePageBook(fileHash);
    };
  }, [fileHash, save]);

  const request = useCallback(async () => {
    const mine = (requests.current += 1);
    setChanging(true);
    const stale = () => mine !== requests.current || !mounted.current;
    setting.current += 1;
    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const at = await place.current.catch(() => lastPlace.current);
        if (stale()) return;
        const result = await window.api.setPageLook(fileHash, filePathRef.current, lookRef.current, at, shownUrl.current);
        if (stale() || (result.success && !result.data)) return;
        if (result.success) {
          latest.current = result.data;
          if (!documentReady.current) return;
          // Asked back to the look that is still on screen.
          if (result.data!.url === shownUrl.current) setChanging(false);
          swapTo(result.data!);
          return;
        }
        // The engine starts again by itself; the book is still where it was.
        if (result.success === false) console.warn("[page-reader] the pages were not set:", result.error);
      }
      failure.current();
    } finally {
      setting.current -= 1;
    }
  }, [fileHash, swapTo]);

  const recoveries = useRef(0);
  const recover = useCallback(async () => {
    documentReady.current = false;
    recoveries.current += 1;
    if (recoveries.current > 3) {
      failure.current();
      return false;
    }
    const before = latest.current?.url;
    await request();
    return mounted.current && latest.current !== null && latest.current.url !== before;
  }, [request]);

  const showLook = useCallback((next: PageLook) => {
    if (sameLook(next, lookRef.current)) return;
    lookRef.current = next;
    setLook(next);
    void request();
  }, [request]);
  const changeLook = useCallback((change: Partial<PageLook>) => {
    const next = normalizePageLook({ ...lookRef.current, ...change });
    savePageLook(fileHash, next);
    showLook(next);
  }, [fileHash, showLook]);
  const resetLook = useCallback(() => {
    savePageLook(fileHash, null);
    showLook(defaultPageLook());
  }, [fileHash, showLook]);

  const connect = useCallback((send: Post) => {
    post.current = send;
  }, []);

  const handleEvent = useCallback((event: PdfViewerEvent) => {
    if (event.type === "lyceum-pdfjs:ready") {
      documentReady.current = false;
    } else if (event.type === EVT_DOCUMENT_READY) {
      documentReady.current = true;
      recoveries.current = 0;
      if (setting.current === 0 && latest.current?.url === shownUrl.current) setChanging(false);
      const pages = latest.current;
      if (!pages) return;
      post.current(CMD_SHOW_SPOT, {
        spot: { ...toViewer(pages.spot), ...(lastPlace.current === "0:0" ? { top: 0 } : {}) },
        scale: scale.current,
        // A comic never opened before: the whole page.
        fit: fit.current ?? (pages.pictures && scale.current === undefined ? "page" : undefined),
        pictures: pages.pictures,
      });
      if (pages.url !== shownUrl.current) swapTo(pages);
    } else if (event.type === EVT_PAGES_SWAPPED) {
      if (event.failed) {
        if (event.url !== latest.current?.url) return;
        swapFailures.current += 1;
        if (swapFailures.current > 2) failure.current();
        else void request();
        return;
      }
      swapFailures.current = 0;
      if (event.url === latest.current?.url && setting.current === 0) setChanging(false);
      shownUrl.current = event.url;
      if (event.url === latest.current?.url) setShown(latest.current);
    } else if (event.type === EVT_READING_SPOT) {
      // Heights only mean something in the pages the engine set last.
      if (setting.current > 0 || latest.current?.url !== shownUrl.current) return;
      spot.current = event.spot;
      const asked = window.api.findPagePlace(fileHash, event.spot.page - 1, event.spot.top).then((result) => {
        if (result.success === false) throw new Error(result.error);
        return result.data;
      });
      place.current = asked;
      asked.then((found) => {
        if (place.current !== asked) return;
        lastPlace.current = found;
        scheduleSave();
      }).catch(() => undefined);
    } else if (event.type === EVT_BAR_STATE && documentReady.current) {
      if (fit.current === event.bar.fit) return;
      fit.current = event.bar.fit;
      scheduleSave();
    } else if (event.type === EVT_STATE_CHANGED && documentReady.current) {
      scale.current = event.state.currentScale;
      if (setting.current === 0 && latest.current?.url === shownUrl.current) {
        progress.current = latest.current.printed[event.state.page - 1] ?? event.state.page;
      }
      scheduleSave();
    }
  }, [fileHash, request, scheduleSave, swapTo]);

  const sendLookState = useCallback(() => {
    post.current(CMD_SET_LOOK_STATE, { paper: paperColors(lookRef.current.paper).paper });
  }, []);

  const url = shown?.url;
  const findSpots = useCallback(async (places: string[]) => {
    const result = url ? await window.api.findPageSpots(fileHash, url, places) : null;
    return result?.success ? result.data : null;
  }, [fileHash, url]);
  const findPlace = useCallback(async ({ page, top, bottom }: PdfSpot) => {
    const result = await window.api.findPagePlace(fileHash, page - 1, (top + bottom) / 2);
    return result.success ? result.data : null;
  }, [fileHash]);

  const file = useCallback(async (plain = false) => {
    if (plain && lookRef.current.paper !== "white") {
      const white = await window.api.getPlainPagesFile(fileHash, filePathRef.current, lookRef.current);
      if (white.success === false) throw new Error(white.error);
      return white.data;
    }
    const result = url ? await window.api.getPagesFile(fileHash, url) : null;
    return result?.success ? result.data : null;
  }, [fileHash, url]);

  const mode = useMemo<BookPagesMode | null>(() => shown && {
    currentUrl: () => latest.current?.url ?? shown.url,
    shownUrl: shown.url,
    printedPage: (page) => shown.printed[page - 1] ?? page,
    printedTotal: shown.printed.at(-1) ?? shown.pages,
    findSpots,
    findPlace,
    file,
    recover,
    connect,
    handleEvent,
  }, [connect, file, findPlace, findSpots, handleEvent, recover, shown]);

  return { changing, mode, look, changeLook, resetLook, pictures: shown?.pictures ?? false, sendLookState };
}
