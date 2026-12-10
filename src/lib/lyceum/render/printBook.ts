/**
 * Prints prepared HTML to PDF through an {@link HtmlToPdfRenderer}: the book
 * path (EPUB/HTML/TXT/MOBI/FB2 -> HTML -> PDF) and the Word path (page layout,
 * header/footer variants). Shared by the desktop app and the command line, so
 * both produce the same PDF for the same input and options.
 */
import fs from "node:fs";
import path from "node:path";
import type { DocxPrintPreparation } from "../importers/docxImporter";
import type { PrintTemplates } from "../docx";
import type { LyceumConversionOptions } from "../schema/types";
import { finishPdf } from "./docxPdfFinish";
import { throwIfAborted, type HtmlToPdfRenderer, type PdfPrintSettings } from "./ports";

/** Print settings for a reflowable book: the page size and outline options of the conversion. */
export function bookPrintSettings(options: LyceumConversionOptions = {}): PdfPrintSettings {
  return {
    printBackground: true,
    preferCSSPageSize: true,
    displayHeaderFooter: false,
    landscape: false,
    pageSize: options.pdfPageSize || "A4",
    generateTaggedPDF: true,
    generateDocumentOutline: options.pdfGenerateOutline !== false,
  };
}

async function writeOutput(outputPath: string, bytes: Uint8Array) {
  await fs.promises.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.promises.writeFile(outputPath, bytes);
}

/** Paginates a book's HTML export into `outputPath`. */
export async function printBookHtmlToPdf(
  renderer: HtmlToPdfRenderer,
  htmlPath: string,
  outputPath: string,
  options: LyceumConversionOptions = {},
  signal?: AbortSignal,
): Promise<void> {
  throwIfAborted(signal);
  const [pdf] = await renderer.printHtml({ htmlPath, prints: [bookPrintSettings(options)], signal });
  throwIfAborted(signal);
  if (!pdf) throw new Error("The PDF renderer returned no file.");
  await writeOutput(outputPath, pdf);
}

const EMPTY_TEMPLATE = "<span></span>";

function hasTemplates(templates: PrintTemplates | undefined) {
  return Boolean(templates?.header || templates?.footer);
}

function docxPrintSettings(templates: PrintTemplates | undefined): PdfPrintSettings {
  return {
    printBackground: true,
    preferCSSPageSize: true,
    displayHeaderFooter: hasTemplates(templates),
    headerTemplate: templates?.header || EMPTY_TEMPLATE,
    footerTemplate: templates?.footer || EMPTY_TEMPLATE,
    generateTaggedPDF: true,
    generateDocumentOutline: true,
  };
}

/**
 * Prints a Word document prepared by `prepareDocxPrintFile` and finishes the
 * PDF (metadata, per-page header/footer variants). Returns the page count.
 */
export async function printDocxHtmlToPdf(
  renderer: HtmlToPdfRenderer,
  htmlPath: string,
  outputPath: string,
  preparation: DocxPrintPreparation,
  signal?: AbortSignal,
): Promise<number> {
  const { templates } = preparation;
  // A defined but empty variant (e.g. "different first page" to keep the
  // cover clean) still differs from the default: its pages stay bare.
  const hasVariants = templates.first !== undefined || templates.even !== undefined;

  // The page is loaded once and printed once per header/footer variant.
  type Slot = "base" | "default" | "first" | "even";
  const slots: Slot[] = [];
  const prints: PdfPrintSettings[] = [];
  const add = (slot: Slot, variant: PrintTemplates | undefined) => {
    slots.push(slot);
    prints.push(docxPrintSettings(variant));
  };
  if (!hasVariants) {
    add("base", templates.default);
  } else {
    add("base", undefined);
    if (hasTemplates(templates.default)) add("default", templates.default);
    if (templates.first !== undefined && hasTemplates(templates.first)) add("first", templates.first);
    if (templates.even !== undefined && hasTemplates(templates.even)) add("even", templates.even);
  }

  throwIfAborted(signal);
  const printed = await renderer.printHtml({ htmlPath, prints, signal });
  throwIfAborted(signal);
  const bySlot = new Map<Slot, Uint8Array>();
  slots.forEach((slot, index) => {
    const bytes = printed[index];
    if (bytes) bySlot.set(slot, bytes);
  });
  const base = bySlot.get("base");
  if (!base) throw new Error("The PDF renderer returned no file.");

  const variants: { default?: Uint8Array; first?: Uint8Array; even?: Uint8Array } = {};
  if (hasVariants) {
    if (bySlot.has("default")) variants.default = bySlot.get("default");
    // An empty array marks a defined-but-blank variant.
    if (templates.first !== undefined) variants.first = bySlot.get("first") ?? new Uint8Array(0);
    if (templates.even !== undefined) variants.even = bySlot.get("even") ?? new Uint8Array(0);
  }

  const finished = await finishPdf(base, variants, preparation);
  await writeOutput(outputPath, finished.bytes);
  return finished.pageCount;
}
