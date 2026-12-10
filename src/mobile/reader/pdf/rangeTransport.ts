import type { PDFDataRangeTransport } from "pdfjs-dist";
import { loadPdfJs } from "./sharedPdfWorker";
import { readRange, remoteFileLength } from "./rangedFile";

const INITIAL_BYTES = 1 << 16;
/** Below this size one read of the whole file beats many small round trips. */
const WHOLE_FILE_BYTES = 6 * 1024 * 1024;

/**
 * A pdf.js source for a local file URL that only reads the byte ranges pdf.js
 * asks for, so opening a 30 MB book at page 300 reads a few hundred KB.
 * Small files are read whole in one go. Returns null when the size can't be
 * learned; callers then fall back to `url`.
 */
export async function createPdfSource(url: string): Promise<{ data: Uint8Array } | { range: PDFDataRangeTransport } | null> {
  const pdfjs = await loadPdfJs();
  const length = await remoteFileLength(url).catch(() => null);
  if (!length) return null;
  if (length <= WHOLE_FILE_BYTES) return { data: await readRange(url, 0, length) };
  const initialData = await readRange(url, 0, Math.min(length, INITIAL_BYTES));
  const Base = pdfjs.PDFDataRangeTransport as unknown as typeof PDFDataRangeTransport;
  class LocalRangeTransport extends Base {
    private aborted = false;
    override requestDataRange(begin: number, end: number) {
      readRange(url, begin, end)
        .then((chunk) => { if (!this.aborted) this.onDataRange(begin, chunk); })
        .catch(() => undefined);
    }
    override abort() { this.aborted = true; }
  }
  const transport = new LocalRangeTransport(length, initialData);
  // pdf.js waits for this before wiring progress listeners.
  transport.transportReady();
  return { range: transport };
}
