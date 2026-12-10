import { Capacitor, registerPlugin } from "@capacitor/core";
import type { PDFDocumentProxy } from "pdfjs-dist";

/**
 * Where page images come from. The surface only ever shows images (never a
 * canvas being drawn), so a slow page can't stall a gesture: the GPU keeps
 * moving what is already on screen while the next image is prepared.
 *
 * - Native: Android's PDF renderer (PDFium) writes JPEGs the WebView loads by
 *   URL. Fast for scans, and the drawing happens off the WebView entirely.
 * - pdf.js: the fallback (browsers, password-protected files).
 */
export interface PageSize { width: number; height: number }

export interface TileRect { x: number; y: number; width: number; height: number }

export interface PageImageSource {
  readonly kind: "native" | "pdfjs";
  readonly pageCount: number;
  /** Unrotated page sizes in PDF points. */
  readonly sizes: PageSize[];
  /** URL of a stored low-resolution preview, if one may exist (it is checked by loading it). */
  previewUrl(page: number, rotation: number): string | null;
  renderPreview(page: number, rotation: number): Promise<string>;
  render(page: number, width: number, rotation: number, generation: number, tile?: TileRect): Promise<string>;
  setGeneration(generation: number): void;
  close(): void;
}

export const PREVIEW_PIXEL_WIDTH = 320;

interface NativePdfPlugin {
  open(options: { source: string }): Promise<{ id: string; key: string; pageCount: number; sizes: number[]; previewDir: string }>;
  render(options: { id: string; page: number; width: number; rotation: number; generation: number; preview?: boolean; tile?: TileRect }): Promise<{ path: string }>;
  setGeneration(options: { id: string; generation: number }): Promise<void>;
  close(options: { id: string }): Promise<void>;
  forget(options: { key: string }): Promise<void>;
}

const NativePdf = registerPlugin<NativePdfPlugin>("LyceumPdf");

export function supportsNativePdf() {
  return Capacitor.getPlatform() === "android" && Capacitor.isPluginAvailable("LyceumPdf");
}

function fileUrl(path: string) {
  return Capacitor.convertFileSrc(path.startsWith("file://") ? path : `file://${path}`);
}

const PREVIEW_DIR_KEY = "lyceum:pdf-preview-dir:";

/**
 * Stored preview of a page of a book opened before, known without opening the
 * file: the reader shows it the instant the book is tapped.
 */
export function rememberedPreviewUrl(bookId: string | undefined, page: number, rotation: number) {
  if (!bookId || !supportsNativePdf()) return null;
  try {
    const dir = localStorage.getItem(PREVIEW_DIR_KEY + bookId);
    return dir ? fileUrl(`${dir}/p${page}_w${PREVIEW_PIXEL_WIDTH}_r${rotation}.jpg`) : null;
  } catch {
    return null;
  }
}

export function rememberPreviewDir(bookId: string | undefined, dir: string) {
  if (!bookId) return;
  try { localStorage.setItem(PREVIEW_DIR_KEY + bookId, dir); } catch { /* only a speed-up */ }
}

/** Deletes every stored image of a book (when the book is removed from the library). */
export async function forgetBookPages(bookId: string) {
  let dir: string | null = null;
  try {
    dir = localStorage.getItem(PREVIEW_DIR_KEY + bookId);
    localStorage.removeItem(PREVIEW_DIR_KEY + bookId);
  } catch { /* nothing stored */ }
  const key = dir?.split("/").pop();
  if (key && supportsNativePdf()) await NativePdf.forget({ key }).catch(() => undefined);
}

export class PasswordRequiredError extends Error {
  constructor() { super("PASSWORD"); }
}

export async function openNativePages(source: string, bookId?: string): Promise<PageImageSource> {
  let opened: Awaited<ReturnType<NativePdfPlugin["open"]>>;
  try {
    opened = await NativePdf.open({ source });
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code === "PASSWORD" || /PASSWORD/.test(String((error as Error)?.message))) throw new PasswordRequiredError();
    throw error;
  }
  rememberPreviewDir(bookId, opened.previewDir);
  const sizes: PageSize[] = [];
  for (let index = 0; index < opened.pageCount; index += 1) {
    sizes.push({ width: opened.sizes[index * 2] || 612, height: opened.sizes[index * 2 + 1] || 792 });
  }
  let closed = false;
  return {
    kind: "native",
    pageCount: opened.pageCount,
    sizes,
    previewUrl: (page, rotation) => fileUrl(`${opened.previewDir}/p${page}_w${PREVIEW_PIXEL_WIDTH}_r${rotation}.jpg`),
    async renderPreview(page, rotation) {
      const { path } = await NativePdf.render({ id: opened.id, page: page - 1, width: PREVIEW_PIXEL_WIDTH, rotation, generation: 0, preview: true });
      return fileUrl(path);
    },
    async render(page, width, rotation, generation, tile) {
      const { path } = await NativePdf.render({ id: opened.id, page: page - 1, width, rotation, generation, tile });
      return fileUrl(path);
    },
    setGeneration(generation) {
      if (!closed) void NativePdf.setGeneration({ id: opened.id, generation }).catch(() => undefined);
    },
    close() {
      if (closed) return;
      closed = true;
      void NativePdf.close({ id: opened.id }).catch(() => undefined);
    },
  };
}

/** pdf.js fallback: draws into a canvas off screen and hands back a blob URL. */
export async function openPdfJsPages(pdf: PDFDocumentProxy): Promise<PageImageSource> {
  const sizes: PageSize[] = [];
  // Sizes come from the first page and are refined page by page as they load.
  const first = await pdf.getPage(1);
  const firstViewport = first.getViewport({ scale: 1, rotation: 0 });
  for (let index = 0; index < pdf.numPages; index += 1) sizes.push({ width: firstViewport.width, height: firstViewport.height });
  const urls = new Set<string>();
  let generationNow = 0;
  const draw = async (page: number, width: number, rotation: number, generation: number | null, tile?: TileRect) => {
    if (generation !== null && generation < generationNow) throw new Error("STALE");
    const proxy = await pdf.getPage(page);
    const base = proxy.getViewport({ scale: 1, rotation: (proxy.rotate + rotation) % 360 });
    const scale = width / base.width;
    const viewport = proxy.getViewport({ scale, rotation: (proxy.rotate + rotation) % 360 });
    const area = tile || { x: 0, y: 0, width: 1, height: 1 };
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(viewport.width * area.width));
    canvas.height = Math.max(1, Math.round(viewport.height * area.height));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("NO_CANVAS");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    await proxy.render({
      canvasContext: context,
      viewport,
      transform: [1, 0, 0, 1, -area.x * viewport.width, -area.y * viewport.height],
    }).promise;
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.88));
    if (!blob) throw new Error("NO_BLOB");
    const url = URL.createObjectURL(blob);
    urls.add(url);
    return url;
  };
  return {
    kind: "pdfjs",
    pageCount: pdf.numPages,
    sizes,
    previewUrl: () => null,
    renderPreview: (page, rotation) => draw(page, PREVIEW_PIXEL_WIDTH, rotation, null),
    render: (page, width, rotation, generation, tile) => draw(page, width, rotation, generation, tile),
    setGeneration(generation) { generationNow = generation; },
    close() {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    },
  };
}
