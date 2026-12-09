/**
 * HTML -> PDF rendering port. The conversion core prepares a self-contained
 * HTML file (book, Word document) and a renderer paginates it with Chromium.
 *
 * Implementations:
 * - desktop app: an in-process hidden BrowserWindow (electron/infrastructure);
 * - command line: a headless Electron subprocess or a system Chrome/Chromium
 *   driven over the DevTools protocol (see ./selectRenderer.ts).
 *
 * Nothing in this module touches Electron or spawns processes.
 */

/** Environment variables as plain data (process.env or a test double). */
export type EnvironmentVariables = Record<string, string | undefined>;

export type PdfPaperName = "A0" | "A1" | "A2" | "A3" | "A4" | "A5" | "A6" | "Letter" | "Legal" | "Tabloid" | "Ledger";

/** Paper sizes in inches, as Chromium's print pipeline defines them. */
export const PDF_PAPER_SIZES_IN: Record<PdfPaperName, { width: number; height: number }> = {
  A0: { width: 33.1, height: 46.8 },
  A1: { width: 23.4, height: 33.1 },
  A2: { width: 16.54, height: 23.4 },
  A3: { width: 11.7, height: 16.54 },
  A4: { width: 8.27, height: 11.7 },
  A5: { width: 5.83, height: 8.27 },
  A6: { width: 4.13, height: 5.83 },
  Letter: { width: 8.5, height: 11 },
  Legal: { width: 8.5, height: 14 },
  Tabloid: { width: 11, height: 17 },
  Ledger: { width: 17, height: 11 },
};

/** Margins in inches. Chromium's default is 1 cm (~0.4 in) on every side. */
export interface PdfMarginsIn {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/** One `printToPDF` call. Field names follow Chromium's print options. */
export interface PdfPrintSettings {
  pageSize?: PdfPaperName | { width: number; height: number };
  margins?: PdfMarginsIn;
  landscape?: boolean;
  preferCSSPageSize?: boolean;
  printBackground?: boolean;
  displayHeaderFooter?: boolean;
  headerTemplate?: string;
  footerTemplate?: string;
  generateTaggedPDF?: boolean;
  generateDocumentOutline?: boolean;
}

export interface HtmlToPdfJob {
  /** Absolute path of a local HTML file; relative assets resolve next to it. */
  htmlPath: string;
  /**
   * The page is loaded once and printed once per entry (Word documents print
   * header/footer variants of the same layout).
   */
  prints: PdfPrintSettings[];
  signal?: AbortSignal;
}

export type HtmlToPdfRendererKind = "electron" | "electron-subprocess" | "chromium-cdp";

export interface HtmlToPdfRenderer {
  readonly kind: HtmlToPdfRendererKind;
  /** Human readable, e.g. "Chromium 124.0 at /usr/bin/chromium". */
  readonly description: string;
  /** Returns one PDF per `job.prints` entry, in order. */
  printHtml(job: HtmlToPdfJob): Promise<Uint8Array[]>;
  dispose(): Promise<void>;
}

/**
 * Evaluated in the page before printing: waits for web fonts and every image
 * (loaded or failed), so the PDF never captures a half-loaded layout.
 */
export const WAIT_FOR_PAGE_ASSETS_SCRIPT = `Promise.all([
  document.fonts ? document.fonts.ready : Promise.resolve(),
  ...Array.from(document.images).map((image) => image.complete
    ? Promise.resolve()
    : new Promise((resolve) => {
        image.addEventListener('load', resolve, { once: true });
        image.addEventListener('error', resolve, { once: true });
      }))
]).then(() => true)`;

export function resolvePaperSize(pageSize: PdfPrintSettings["pageSize"]): { width: number; height: number } {
  if (!pageSize) return PDF_PAPER_SIZES_IN.A4;
  if (typeof pageSize === "string") return PDF_PAPER_SIZES_IN[pageSize] ?? PDF_PAPER_SIZES_IN.A4;
  return pageSize;
}

export function abortError(message = "Conversao cancelada") {
  return new DOMException(message, "AbortError");
}

export function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw abortError();
}

/** Raised when no PDF engine is available; the message says how to get one. */
export class PdfRendererUnavailableError extends Error {
  readonly tried: string[];
  constructor(message: string, tried: string[] = []) {
    super(message);
    this.name = "PdfRendererUnavailableError";
    this.tried = tried;
  }
}
