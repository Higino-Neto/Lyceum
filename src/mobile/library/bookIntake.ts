import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.mjs?url";
import { cleanPdfMetadata, titleFromFileName } from "../../core/metadata/pdfInfoText";
import { extractMobileMetadata } from "../mobileMetadata";
import { extractThumbnailFromDataUrl } from "../thumbnailExtractor";
import type { MobileBook, MobileFileType } from "../types";
import { LyceumFiles, nativePaths, supportsNativeFiles, webUrlFor } from "../platform/nativeFiles";

/**
 * Background "intake" for a book that is already in the library: metadata,
 * cover and (for PDFs) whether it has a real text layer. PDFs are read
 * through range requests on the local URL, so a 200 MB scan never has to be
 * loaded into JavaScript memory just to show its cover.
 */
const COVER_WIDTH = 360;

export function inferFileTypeFromName(name: string, mimeType = ""): MobileFileType | "docx" | null {
  const lower = name.toLowerCase();
  if (mimeType === "application/pdf" || lower.endsWith(".pdf")) return "pdf";
  if (mimeType === "application/epub+zip" || lower.endsWith(".epub")) return "epub";
  if (lower.endsWith(".docx") || mimeType.includes("wordprocessingml")) return "docx";
  if (mimeType.startsWith("text/plain") || lower.endsWith(".txt")) return "txt";
  return null;
}

export function readableTitle(fileName: string) {
  return titleFromFileName(fileName) || fileName;
}

async function canvasToJpegBase64(canvas: HTMLCanvasElement) {
  const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
  return dataUrl.slice(dataUrl.indexOf(",") + 1);
}

async function saveCover(bookId: string, base64: string): Promise<Partial<MobileBook>> {
  if (!supportsNativeFiles()) {
    return { thumbnailUrl: `data:image/jpeg;base64,${base64}`, thumbnailSource: "extracted", thumbnailExtractAttempted: true };
  }
  const relative = `lyceum-thumbnails/${bookId.replace(/[^a-zA-Z0-9._-]+/g, "-")}-cover-${Date.now().toString(36)}.jpg`;
  const { path } = await LyceumFiles.writeBase64({ path: relative, data: base64 });
  return { thumbnailPath: relative, thumbnailUrl: webUrlFor(path), thumbnailSource: "extracted", thumbnailExtractAttempted: true };
}

async function pdfIntake(url: string, book: MobileBook): Promise<Partial<MobileBook>> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  const task = pdfjs.getDocument({ url, isEvalSupported: false, disableAutoFetch: true, disableStream: true, rangeChunkSize: 256 * 1024 });
  task.onPassword = () => { void task.destroy(); };
  const patch: Partial<MobileBook> = { thumbnailExtractAttempted: true };
  try {
    const doc = await task.promise;
    patch.totalPages = doc.numPages;
    const info = (await doc.getMetadata().catch(() => null))?.info as Record<string, unknown> | undefined;
    const cleaned = cleanPdfMetadata({ title: info?.Title, author: info?.Author }, book.fileName);
    patch.title = cleaned.title;
    if (cleaned.author) patch.author = cleaned.author;

    // Text layer probe: a scan has (almost) no text on its first pages.
    let characters = 0;
    const probePages = Math.min(doc.numPages, 4);
    for (let index = 1; index <= probePages; index += 1) {
      const page = await doc.getPage(index);
      const content = await page.getTextContent();
      for (const item of content.items) if ("str" in item) characters += item.str.trim().length;
      page.cleanup();
    }
    patch.textQuality = characters / probePages < 120 ? "low" : "ok";

    const first = await doc.getPage(1);
    const viewport = first.getViewport({ scale: 1 });
    const scale = COVER_WIDTH / viewport.width;
    const scaled = first.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(scaled.width);
    canvas.height = Math.round(scaled.height);
    const context = canvas.getContext("2d", { alpha: false });
    if (context) {
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      await first.render({ canvasContext: context, viewport: scaled }).promise;
      Object.assign(patch, await saveCover(book.id, await canvasToJpegBase64(canvas)));
    }
    canvas.width = 0;
    canvas.height = 0;
    first.cleanup();
  } finally {
    await task.destroy().catch(() => undefined);
  }
  return patch;
}

async function epubIntake(url: string, book: MobileBook): Promise<Partial<MobileBook>> {
  const response = await fetch(url);
  const blob = await response.blob();
  const file = new File([blob], book.fileName, { type: "application/epub+zip" });
  const metadata = await extractMobileMetadata(file, "epub").catch(() => ({} as Partial<MobileBook>));
  const patch: Partial<MobileBook> = { ...metadata, thumbnailExtractAttempted: true };
  const objectUrl = URL.createObjectURL(blob);
  try {
    const cover = await extractThumbnailFromDataUrl(objectUrl, "epub").catch(() => undefined);
    if (cover) Object.assign(patch, await saveCover(book.id, cover.slice(cover.indexOf(",") + 1)));
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
  return patch;
}

/** Runs intake for one book; never throws (a broken file just keeps its defaults). */
export async function runBookIntake(book: MobileBook, url: string): Promise<Partial<MobileBook>> {
  try {
    if (book.fileType === "pdf") return await pdfIntake(url, book);
    if (book.fileType === "epub") return await epubIntake(url, book);
  } catch (error) {
    console.warn("[intake] failed", book.fileName, error);
  }
  return { thumbnailExtractAttempted: true };
}

export async function appFilesRoot() {
  return supportsNativeFiles() ? (await nativePaths()).files : "";
}
