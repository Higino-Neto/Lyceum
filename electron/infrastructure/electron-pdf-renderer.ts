/**
 * HTML -> PDF renderer port implemented with a hidden BrowserWindow of the
 * running Electron process. Used by the desktop app and by the headless print
 * host the command line spawns (offscreen there, since no display exists).
 */
import electron from "electron";
import { pathToFileURL } from "node:url";
import {
  WAIT_FOR_PAGE_ASSETS_SCRIPT,
  abortError,
  resolvePaperSize,
  throwIfAborted,
  type HtmlToPdfJob,
  type HtmlToPdfRenderer,
  type PdfPrintSettings,
} from "../../src/lib/lyceum/render/ports";
import { disposeWindow } from "../services/offscreen-window";

const { BrowserWindow } = electron;

export interface ElectronPdfRendererOptions {
  /** Render without a display (headless print host). */
  offscreen?: boolean;
  /** Electron session to load pages in (e.g. one that blocks the network). */
  session?: Electron.Session;
}

export function toElectronPrintOptions(settings: PdfPrintSettings): Electron.PrintToPDFOptions {
  const options: Electron.PrintToPDFOptions = {
    printBackground: settings.printBackground ?? true,
    preferCSSPageSize: settings.preferCSSPageSize ?? true,
    displayHeaderFooter: settings.displayHeaderFooter ?? false,
    landscape: settings.landscape ?? false,
    generateTaggedPDF: settings.generateTaggedPDF ?? true,
    generateDocumentOutline: settings.generateDocumentOutline ?? true,
    pageSize: typeof settings.pageSize === "string" || settings.pageSize === undefined
      ? settings.pageSize ?? "A4"
      : resolvePaperSize(settings.pageSize),
  };
  if (settings.headerTemplate !== undefined) options.headerTemplate = settings.headerTemplate;
  if (settings.footerTemplate !== undefined) options.footerTemplate = settings.footerTemplate;
  if (settings.margins) options.margins = { ...settings.margins };
  return options;
}

export class ElectronPdfRenderer implements HtmlToPdfRenderer {
  readonly kind = "electron" as const;
  readonly description = `Electron ${process.versions.electron} (Chromium ${process.versions.chrome})`;

  constructor(private readonly options: ElectronPdfRendererOptions = {}) {}

  async printHtml(job: HtmlToPdfJob): Promise<Uint8Array[]> {
    const { signal } = job;
    const printer = new BrowserWindow({
      show: false,
      backgroundColor: "#ffffff",
      webPreferences: {
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        javascript: true,
        offscreen: this.options.offscreen === true,
        session: this.options.session,
      },
    });
    const abortPrinter = () => {
      if (!printer.isDestroyed()) printer.destroy();
    };
    signal?.addEventListener("abort", abortPrinter, { once: true });
    try {
      throwIfAborted(signal);
      await printer.loadURL(pathToFileURL(job.htmlPath).href);
      throwIfAborted(signal);
      await printer.webContents.executeJavaScript(WAIT_FOR_PAGE_ASSETS_SCRIPT, true);
      const results: Uint8Array[] = [];
      for (const settings of job.prints) {
        throwIfAborted(signal);
        results.push(await printer.webContents.printToPDF(toElectronPrintOptions(settings)));
      }
      throwIfAborted(signal);
      return results;
    } catch (error) {
      if (signal?.aborted) throw abortError();
      throw error;
    } finally {
      signal?.removeEventListener("abort", abortPrinter);
      await disposeWindow(printer);
    }
  }

  async dispose(): Promise<void> {
    // Windows are per job; nothing is kept between jobs.
  }
}
