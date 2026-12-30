import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import electron, { type IpcMain, type SaveDialogOptions, type SaveDialogReturnValue } from "electron";
import { duplexEdge, PRINT_SIZES } from "../../src/core/pdf/print";
import { filePathString, nonEmptyString } from "../ipc/validation";
import { isPathWithin } from "../services/file-service";
import { bookPdfSource } from "../services/book-pdf";
import type { PdfToolRequest, PdfToolResponse } from "../services/pdf-tools-types";
import type { PrintBookRequest, PrintBookResult, PrinterChoice } from "../services/print-types";
import { say } from "../main-text";

export interface PrintDependencies {
  bookPath: (fileHash: string) => string | null;
  pagesFolder: () => string;
  showSaveDialog: (options: SaveDialogOptions) => Promise<SaveDialogReturnValue>;
  runPdfTool: (request: PdfToolRequest) => Promise<PdfToolResponse>;
}

const MAX_COPIES = 99;
const PREVIEW_SIZE = 900;
const PRINT_LIMIT_MS = 60_000;

/** CUPS takes the PDF as it is (Linux and macOS). */
export function lpArguments(request: PrintBookRequest, filePath: string): string[] {
  const edge = duplexEdge(request.duplex, request.perSheet);
  return [
    "-d", request.printer ?? "",
    "-n", String(request.copies),
    "-t", request.title || "Lyceum",
    "-o", `sides=${edge ? `two-sided-${edge}-edge` : "one-sided"}`,
    "-o", `media=${{ a4: "A4", letter: "Letter", a5: "A5" }[request.paperSize]}`,
    ...(request.gray ? ["-o", "print-color-mode=monochrome"] : []),
    "--", filePath,
  ];
}

function printWithCups(request: PrintBookRequest, filePath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile("lp", lpArguments(request, filePath), { timeout: PRINT_LIMIT_MS }, (error, _, details) => {
      if (error) reject(new Error(details.trim() || error.message));
      else resolve();
    });
  });
}

/** On Windows, through Chromium's own PDF viewer. */
async function printWithChromium(request: PrintBookRequest, filePath: string): Promise<void> {
  const window = new electron.BrowserWindow({ show: false, webPreferences: { plugins: true, sandbox: true } });
  try {
    await window.loadURL(pathToFileURL(filePath).toString());
    // The viewer loads the file after the page that holds it.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const edge = duplexEdge(request.duplex, request.perSheet);
    await new Promise<void>((resolve, reject) => {
      window.webContents.print({
        silent: true,
        deviceName: request.printer ?? undefined,
        copies: request.copies,
        color: !request.gray,
        duplexMode: edge === "long" ? "longEdge" : edge === "short" ? "shortEdge" : "simplex",
        pageSize: ({ a4: "A4", letter: "Letter", a5: "A5" } as const)[request.paperSize],
        margins: { marginType: "none" },
      }, (success, reason) => (success ? resolve() : reject(new Error(reason))));
    });
  } finally {
    window.destroy();
  }
}

export function registerPrintHandlers(ipcMain: IpcMain, dependencies: PrintDependencies): void {
  ipcMain.handle("print:printers", async (event): Promise<PrinterChoice[]> => {
    const printers = await event.sender.getPrintersAsync();
    return printers.map((printer) => ({
      name: printer.name,
      label: printer.displayName || printer.name,
      isDefault: (printer as { isDefault?: boolean }).isDefault === true,
    }));
  });

  /** Pages of a file that is not on screen: those Lyceum set on white paper. */
  ipcMain.handle("print:preview", async (_, filePath: unknown, page: unknown): Promise<string | null> => {
    const file = path.resolve(filePathString(filePath, "filePath"));
    if (!isPathWithin(dependencies.pagesFolder(), file) || !Number.isInteger(page)) return null;
    const answer = await dependencies.runPdfTool({ operation: "thumbnails", input: { filePath: file, pages: [page as number], maxDimension: PREVIEW_SIZE } }).catch(() => null);
    return answer?.operation === "thumbnails" ? answer.thumbnails[0]?.dataUrl ?? null : null;
  });

  ipcMain.handle("print:book", async (event, request: PrintBookRequest): Promise<PrintBookResult> => {
    let workspace: string | null = null;
    try {
      const original = dependencies.bookPath(nonEmptyString(request.fileHash, "fileHash", 128)) ?? filePathString(request.filePath, "filePath");
      if (!Array.isArray(request.pages) || !request.pages.length || !request.pages.every((page) => Number.isInteger(page) && page > 0)) throw new Error(say("No page to print", "Nenhuma página para imprimir"));
      if (![1, 2, 4].includes(request.perSheet) || !(request.paperSize in PRINT_SIZES)) throw new Error(say("Unknown paper size", "Folha desconhecida"));
      const copies = Math.max(1, Math.min(MAX_COPIES, Math.round(Number(request.copies)) || 1));
      const title = String(request.title ?? "").replace(/[\\/:*?"<>|\s]+/g, " ").replace(/^[.\s-]+/, "").trim().slice(0, 200) || "Lyceum";
      if (request.printer !== null && !(await event.sender.getPrintersAsync()).some(({ name }) => name === request.printer)) throw new Error(say("Printer not found", "Impressora não encontrada"));

      let destination: string | null = null;
      if (request.printer === null) {
        const chosen = await dependencies.showSaveDialog({ defaultPath: `${title}.pdf`, filters: [{ name: "PDF", extensions: ["pdf"] }] });
        if (chosen.canceled || !chosen.filePath) return { success: false, error: "", canceled: true };
        destination = path.extname(chosen.filePath).toLowerCase() === ".pdf" ? chosen.filePath : `${chosen.filePath}.pdf`;
        if (path.resolve(destination) === path.resolve(original)) throw new Error(say("Choose another name: this is the book's own file.", "Escolha outro nome: este é o arquivo do livro."));
      }

      workspace = await fs.promises.mkdtemp(path.join(os.tmpdir(), "lyceum-print-"));
      let source = await bookPdfSource(request, original, dependencies.pagesFolder, workspace);
      const marks = Array.isArray(request.marks) ? request.marks : [];
      if (marks.length > 0 || request.paper !== undefined || request.bleach || request.dropLayer) {
        const marked = path.join(workspace, "marked.pdf");
        await dependencies.runPdfTool({ operation: "mark-pdf", input: { source, outputPath: marked, marks, paper: request.paper, bleach: request.bleach, dropLayer: request.dropLayer } });
        source = marked;
      }
      const ready = path.join(workspace, "print.pdf");
      await dependencies.runPdfTool({
        operation: "impose-pdf",
        input: { source, outputPath: ready, pages: request.pages, perSheet: request.perSheet, paperSize: request.paperSize, notes: request.notes, gray: request.gray === true },
      });
      if (destination) await fs.promises.copyFile(ready, destination);
      else if (process.platform === "win32") await printWithChromium({ ...request, copies, title }, ready);
      else await printWithCups({ ...request, copies, title }, ready);
      return { success: true, filePath: destination };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    } finally {
      if (workspace) await fs.promises.rm(workspace, { recursive: true, force: true }).catch(() => undefined);
    }
  });
}
