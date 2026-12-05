/**
 * Word documents in the PDF Builder: each is printed once to a PDF with its
 * own layout (see docx-pdf.ts) and from then on behaves like any PDF source.
 * The PDFs are cached by the document's content hash for the session and
 * removed when the app quits.
 */
import electron from "electron";
import fs from "node:fs";
import path from "node:path";
import { hashFile } from "../workers/processingClient";
import { convertDocxToPdf } from "./docx-pdf";

const { app } = electron;
const pending = new Map<string, Promise<{ pdfPath: string; pageCount: number }>>();
let cleanupRegistered = false;

function cacheDir() {
  return path.join(app.getPath("temp"), "lyceum-builder");
}

/** Extensions the Builder converts to PDF before using them. */
export const BUILDER_CONVERTIBLE_EXTENSIONS = ["docx"];

export async function prepareBuilderSource(
  filePath: string,
  onProgress?: (progress: number, message?: string) => void,
): Promise<{ pdfPath: string; pageCount: number }> {
  const extension = path.extname(filePath).slice(1).toLowerCase();
  if (!BUILDER_CONVERTIBLE_EXTENSIONS.includes(extension)) throw new Error(`Formato nao suportado: ${extension}`);
  if (!cleanupRegistered) {
    cleanupRegistered = true;
    app.once("will-quit", () => {
      try {
        fs.rmSync(cacheDir(), { recursive: true, force: true });
      } catch {
        // Temp files the OS will clean anyway.
      }
    });
  }
  const { fileHash } = await hashFile(filePath);
  const pdfPath = path.join(cacheDir(), `${fileHash}.pdf`);
  const running = pending.get(pdfPath);
  if (running) return running;
  const job = (async () => {
    if (fs.existsSync(pdfPath)) {
      const { getPdfPageCount } = await import("./document-processing");
      const pageCount = await getPdfPageCount(pdfPath, "[Builder]");
      if (pageCount) return { pdfPath, pageCount };
    }
    await fs.promises.mkdir(cacheDir(), { recursive: true });
    const partial = `${pdfPath}.partial`;
    const { pageCount } = await convertDocxToPdf(filePath, partial, { onProgress });
    await fs.promises.rename(partial, pdfPath);
    return { pdfPath, pageCount };
  })();
  pending.set(pdfPath, job);
  try {
    return await job;
  } finally {
    pending.delete(pdfPath);
  }
}
