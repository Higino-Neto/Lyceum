import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.mjs?url";

type PdfModule = typeof import("pdfjs-dist/build/pdf.mjs");
type PdfWorker = InstanceType<PdfModule["PDFWorker"]>;

let modulePromise: Promise<PdfModule> | null = null;
let worker: PdfWorker | null = null;

/** pdf.js, loaded once. */
export function loadPdfJs() {
  if (!modulePromise) {
    modulePromise = import("pdfjs-dist/build/pdf.mjs").then((pdfjs) => {
      pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
      return pdfjs;
    });
  }
  return modulePromise;
}

/**
 * One pdf.js worker for the whole app. Starting a worker means compiling the
 * ~1 MB worker script, which took most of a second on a low-end phone for
 * every book opened; documents now share the warm one.
 */
export async function sharedPdfWorker() {
  const pdfjs = await loadPdfJs();
  if (!worker || worker.destroyed) worker = new pdfjs.PDFWorker({ name: "lyceum-pdf" });
  return worker;
}

/** Warms pdf.js and its worker while the app is idle, so the first book opens fast too. */
export function preloadPdfEngine(delayMs = 3000) {
  if (typeof window === "undefined") return;
  window.setTimeout(() => {
    const run = () => { void sharedPdfWorker().then((instance) => instance.promise).catch(() => undefined); };
    const idle = (window as Window & { requestIdleCallback?: (callback: () => void) => number }).requestIdleCallback;
    if (idle) idle(run); else run();
  }, delayMs);
}
