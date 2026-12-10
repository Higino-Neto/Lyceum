import { LyceumFiles, supportsNativeFiles, webUrlFor } from "../../platform/nativeFiles";

/**
 * Low-resolution page previews kept on disk, per book.
 *
 * They are what the reader shows before pdf.js has drawn a page: the saved
 * page appears at once when a book opens, and fast scrolling shows a preview
 * instead of a blank page. Previews are a cache: losing them only costs
 * speed.
 */
export const PREVIEW_WIDTH = 240;
const PREVIEW_QUALITY = 0.62;
const INDEX_PREFIX = "lyceum-pdf-previews:";
const ROOT = "lyceum-pdf-previews";

interface PreviewIndex { dir: string; pages: number[]; fitScale?: number }

export function previewDirName(bookId: string) {
  return `${ROOT}/${bookId.replace(/[^a-zA-Z0-9._-]+/g, "-")}`;
}

/** Size of a preview for a page of the given size, keeping its proportions. */
export function previewSize(width: number, height: number, target = PREVIEW_WIDTH) {
  if (!(width > 0) || !(height > 0)) return { width: target, height: Math.round(target * 1.414) };
  const scale = Math.min(1, target / width);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Pages around `current` that still need a preview, nearest first (ties go forward, the reading direction). */
export function missingNeighbours(current: number, total: number, known: ReadonlySet<number>, radius: number) {
  const pages: number[] = [];
  for (let distance = 0; distance <= radius; distance += 1) {
    for (const page of distance === 0 ? [current] : [current + distance, current - distance]) {
      if (page >= 1 && page <= total && !known.has(page)) pages.push(page);
    }
  }
  return pages;
}

/** Which pages should carry their preview now: the visible neighbourhood only, so memory stays flat on long books. */
export function previewWindow(current: number, total: number, radius: number) {
  const first = Math.max(1, current - radius);
  const last = Math.min(total, current + radius);
  return { first, last };
}

export class PagePreviewStore {
  private index: PreviewIndex | null = null;
  private readonly known = new Set<number>();
  private readonly writing = new Set<number>();
  readonly enabled: boolean;

  constructor(private readonly bookId: string, enabled = supportsNativeFiles()) {
    this.enabled = enabled && Boolean(bookId);
    if (!this.enabled) return;
    try {
      const raw = localStorage.getItem(INDEX_PREFIX + bookId);
      const parsed = raw ? JSON.parse(raw) as PreviewIndex : null;
      if (parsed?.dir && Array.isArray(parsed.pages)) {
        this.index = parsed;
        parsed.pages.forEach((page) => this.known.add(page));
      }
    } catch {
      this.index = null;
    }
  }

  get knownPages(): ReadonlySet<number> { return this.known; }

  /** The page-width zoom of this book on this screen, so a zoomed-in book's preview opens at its real size. */
  get fitScale() { return this.index?.fitScale; }

  rememberFitScale(scale: number) {
    if (!this.index || !Number.isFinite(scale) || scale <= 0 || this.index.fitScale === scale) return;
    this.index.fitScale = scale;
    this.persist();
  }

  private persist() {
    if (!this.index) return;
    try { localStorage.setItem(INDEX_PREFIX + this.bookId, JSON.stringify(this.index)); } catch { /* Full storage: previews are only a cache. */ }
  }

  has(page: number) { return this.known.has(page); }

  url(page: number) {
    if (!this.index || !this.known.has(page)) return undefined;
    return webUrlFor(`${this.index.dir}/p${page}.jpg`);
  }

  /** Saves a downscaled copy of an already drawn canvas. */
  async saveCanvas(page: number, source: HTMLCanvasElement) {
    if (!this.enabled || this.known.has(page) || this.writing.has(page) || !source.width || !source.height) return;
    const size = previewSize(source.width, source.height);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (!context) return;
    context.fillStyle = "#fff";
    context.fillRect(0, 0, size.width, size.height);
    context.drawImage(source, 0, 0, size.width, size.height);
    await this.write(page, canvas);
  }

  /** Renders a page straight to a small canvas and saves it (used for pages the reader hasn't drawn yet). */
  async renderPage(pdf: { getPage(page: number): Promise<RenderablePage> }, page: number, signal?: AbortSignal) {
    if (!this.enabled || this.known.has(page) || this.writing.has(page)) return;
    const pdfPage = await pdf.getPage(page);
    if (signal?.aborted) return;
    const base = pdfPage.getViewport({ scale: 1 });
    const viewport = pdfPage.getViewport({ scale: previewSize(base.width, base.height).width / base.width });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) return;
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    await pdfPage.render({ canvas, canvasContext: context, viewport, annotationMode: 0 }).promise;
    if (signal?.aborted) return;
    await this.write(page, canvas);
  }

  private async write(page: number, canvas: HTMLCanvasElement) {
    this.writing.add(page);
    try {
      const data = canvas.toDataURL("image/jpeg", PREVIEW_QUALITY).split(",")[1] ?? "";
      const relative = `${previewDirName(this.bookId)}/p${page}.jpg`;
      const { path } = await LyceumFiles.writeBase64({ path: relative, data });
      const dir = path.slice(0, path.lastIndexOf("/"));
      if (!this.index || this.index.dir !== dir) this.index = { dir, pages: [...this.known], fitScale: this.index?.fitScale };
      this.known.add(page);
      this.index.pages = [...this.known];
      this.persist();
    } catch {
      // A missing preview only means a plain page while pdf.js draws.
    } finally {
      this.writing.delete(page);
    }
  }
}

interface RenderablePage {
  getViewport(options: { scale: number }): { width: number; height: number };
  render(options: Record<string, unknown>): { promise: Promise<unknown> };
}

/** Removes a book's previews (when the book leaves the library). */
export async function removePagePreviews(bookId: string) {
  localStorage.removeItem(INDEX_PREFIX + bookId);
  if (!supportsNativeFiles()) return;
  await LyceumFiles.remove({ path: previewDirName(bookId) }).catch(() => undefined);
}
