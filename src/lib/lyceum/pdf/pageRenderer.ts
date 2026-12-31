import fs from "node:fs";
import { provideNode16Globals } from "./node16Globals";

export interface RenderPdfPageOptions {
  scale?: number;
  maxDimension?: number;
}

export interface RenderedPdfPage {
  data: Buffer;
  width: number;
  height: number;
  pageCount: number;
}

let pdfJsPromise: Promise<typeof import("pdfjs-dist/legacy/build/pdf.mjs")> | null = null;
let canvasPromise: Promise<typeof import("@napi-rs/canvas")> | null = null;

async function loadCanvas() {
  try {
    canvasPromise ||= import("@napi-rs/canvas");
    return await canvasPromise;
  } catch (error) {
    canvasPromise = null;
    throw new Error(
      `Nao foi possivel carregar o renderer nativo de thumbnails PDF: ${
        error instanceof Error ? error.message : String(error)
      }`,
      { cause: error },
    );
  }
}

/** PDF.js would look for its worker as a file beside it, which is not there once it is bundled (Windows Legacy). */
async function loadPdfJsWithWorker() {
  provideNode16Globals();
  const { WorkerMessageHandler } = await import("pdfjs-dist/legacy/build/pdf.worker.mjs") as { WorkerMessageHandler?: unknown };
  Object.assign(globalThis, { pdfjsWorker: { WorkerMessageHandler } });
  return import("pdfjs-dist/legacy/build/pdf.mjs");
}

export async function loadPdfJs() {
  const { DOMMatrix, ImageData, Path2D } = await loadCanvas();
  if (!("DOMMatrix" in globalThis)) {
    Object.defineProperty(globalThis, "DOMMatrix", { configurable: true, value: DOMMatrix });
  }
  if (!("ImageData" in globalThis)) {
    Object.defineProperty(globalThis, "ImageData", { configurable: true, value: ImageData });
  }
  if (!("Path2D" in globalThis)) {
    Object.defineProperty(globalThis, "Path2D", { configurable: true, value: Path2D });
  }
  pdfJsPromise ||= loadPdfJsWithWorker();
  return pdfJsPromise;
}

export async function renderPdfPageToPng(
  pdfPath: string,
  pageNumber: number,
  options: RenderPdfPageOptions = {},
): Promise<RenderedPdfPage> {
  if (!Number.isInteger(pageNumber) || pageNumber < 1) {
    throw new Error(`Numero de pagina PDF invalido: ${pageNumber}`);
  }

  const pdfjs = await loadPdfJs();
  const { createCanvas } = await loadCanvas();
  const bytes = new Uint8Array(await fs.promises.readFile(pdfPath));
  const loadingTask = pdfjs.getDocument({
    data: bytes,
    isEvalSupported: false,
    useSystemFonts: true,
  });
  const document = await loadingTask.promise;

  try {
    if (pageNumber > document.numPages) {
      throw new Error(`Pagina ${pageNumber} nao existe no PDF (${document.numPages} paginas)`);
    }

    const page = await document.getPage(pageNumber);
    try {
      const requestedScale = Math.max(0.1, options.scale ?? 2);
      const initialViewport = page.getViewport({ scale: requestedScale });
      const maxDimension = Math.max(256, options.maxDimension ?? 3200);
      const dimensionScale = Math.min(
        1,
        maxDimension / Math.max(initialViewport.width, initialViewport.height),
      );
      const viewport = dimensionScale < 1
        ? page.getViewport({ scale: requestedScale * dimensionScale })
        : initialViewport;
      const width = Math.max(1, Math.ceil(viewport.width));
      const height = Math.max(1, Math.ceil(viewport.height));
      const canvas = createCanvas(width, height);
      const canvasContext = canvas.getContext("2d");

      await page.render({
        canvasContext: canvasContext as unknown as CanvasRenderingContext2D,
        viewport,
        background: "#ffffff",
      }).promise;

      return {
        data: canvas.toBuffer("image/png"),
        width,
        height,
        pageCount: document.numPages,
      };
    } finally {
      page.cleanup();
    }
  } finally {
    await document.destroy();
  }
}

/**
 * Renders several pages while parsing the document only once — used for page
 * thumbnails, where reopening the PDF per page would dominate the cost.
 * Pages outside the document are skipped.
 */
// Thumbnail requests arrive in small batches while the user scrolls. Re-reading
// and re-parsing a large PDF (hundreds of MB, 1000+ pages) for every batch is
// what made long documents crawl, so the last few documents stay open briefly.
type PdfDocument = Awaited<ReturnType<Awaited<ReturnType<typeof loadPdfJs>>["getDocument"]>["promise"]>;
interface CachedDocument {
  key: string;
  document: Promise<PdfDocument>;
  users: number;
  timer: ReturnType<typeof setTimeout> | null;
}
const DOCUMENT_CACHE_LIMIT = 2;
const DOCUMENT_IDLE_MS = 45_000;
const documentCache = new Map<string, CachedDocument>();

function destroyCached(entry: CachedDocument) {
  documentCache.delete(entry.key);
  if (entry.timer) clearTimeout(entry.timer);
  void entry.document.then((document) => document.destroy()).catch(() => undefined);
}

function scheduleIdle(entry: CachedDocument) {
  if (entry.timer) clearTimeout(entry.timer);
  entry.timer = setTimeout(() => {
    if (entry.users === 0) destroyCached(entry);
  }, DOCUMENT_IDLE_MS);
}

async function acquireCachedDocument(pdfPath: string): Promise<{ document: PdfDocument; release: () => void }> {
  const stat = await fs.promises.stat(pdfPath);
  const key = `${pdfPath}|${stat.size}|${stat.mtimeMs}`;
  let entry = documentCache.get(key);
  if (!entry) {
    // A changed file gets a new key; drop stale versions of the same path.
    for (const other of [...documentCache.values()]) {
      if (other.key.startsWith(`${pdfPath}|`) && other.users === 0) destroyCached(other);
    }
    const pdfjs = await loadPdfJs();
    const document = fs.promises.readFile(pdfPath).then((buffer) =>
      pdfjs.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, useSystemFonts: true }).promise,
    );
    entry = { key, document, users: 0, timer: null };
    documentCache.set(key, entry);
    while (documentCache.size > DOCUMENT_CACHE_LIMIT) {
      const oldest = [...documentCache.values()].find((candidate) => candidate.users === 0 && candidate !== entry);
      if (!oldest) break;
      destroyCached(oldest);
    }
  } else {
    // Refresh LRU order.
    documentCache.delete(key);
    documentCache.set(key, entry);
  }
  const current = entry;
  current.users += 1;
  if (current.timer) clearTimeout(current.timer);
  try {
    const document = await current.document;
    let released = false;
    return {
      document,
      release: () => {
        if (released) return;
        released = true;
        current.users -= 1;
        if (current.users === 0) scheduleIdle(current);
      },
    };
  } catch (error) {
    current.users -= 1;
    destroyCached(current);
    throw error;
  }
}

export async function renderPdfPagesToPng(
  pdfPath: string,
  pageNumbers: number[],
  options: RenderPdfPageOptions = {},
): Promise<Array<RenderedPdfPage & { pageNumber: number }>> {
  const { createCanvas } = await loadCanvas();
  const lease = await acquireCachedDocument(pdfPath);
  const document = lease.document;
  const results: Array<RenderedPdfPage & { pageNumber: number }> = [];

  try {
    for (const pageNumber of pageNumbers) {
      if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > document.numPages) continue;
      const page = await document.getPage(pageNumber);
      try {
        const initialViewport = page.getViewport({ scale: Math.max(0.1, options.scale ?? 1) });
        const maxDimension = Math.max(64, options.maxDimension ?? 512);
        const fit = Math.min(1, maxDimension / Math.max(initialViewport.width, initialViewport.height));
        const viewport = fit < 1 ? page.getViewport({ scale: Math.max(0.1, options.scale ?? 1) * fit }) : initialViewport;
        const width = Math.max(1, Math.ceil(viewport.width));
        const height = Math.max(1, Math.ceil(viewport.height));
        const canvas = createCanvas(width, height);
        await page.render({
          canvasContext: canvas.getContext("2d") as unknown as CanvasRenderingContext2D,
          viewport,
          background: "#ffffff",
        }).promise;
        results.push({ pageNumber, data: canvas.toBuffer("image/png"), width, height, pageCount: document.numPages });
      } finally {
        page.cleanup();
      }
    }
  } finally {
    lease.release();
  }
  return results;
}
