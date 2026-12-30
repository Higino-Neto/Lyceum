import {
  PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRef, PDFStream, StandardFonts,
  concatTransformationMatrix, degrees, drawObject, popGraphicsState, pushGraphicsState, rgb, setGraphicsState,
  type PDFEmbeddedPage, type PDFFont, type PDFPage,
} from "pdf-lib";
import type { ImposePdfInput, PdfToolResult } from "./pdf-tools-types";
import { loadPdf, writeOutput, type PdfToolProgress } from "./pdf-tools";
import { PRINT_SIZES } from "../../src/core/pdf/print";
import { channels } from "./pdf-marks";
import { say } from "../main-text";

/** Most printers cannot reach the edge of the paper. */
const MARGIN = 20;
const GAP = 14;
const NOTE_SIZE = 7.5;
const NOTE_LINE = 10;
/** Of the place of a page, at most, for what was written about it. */
const NOTES_SHARE = 0.35;
const HIDDEN = 2;

const numbers = (array: PDFArray | undefined): number[] | null => {
  const values = array?.asArray().map((value) => (value instanceof PDFNumber ? value.asNumber() : NaN));
  return values?.every(Number.isFinite) ? values : null;
};

/** Highlights, drawings and forms become part of the page: only that is placed on a sheet. */
function flattenAnnotations(pdf: PDFDocument, page: PDFPage): void {
  const annotations = page.node.Annots();
  if (!annotations) return;
  page.node.normalize();
  for (let index = 0; index < annotations.size(); index += 1) {
    const annotation = pdf.context.lookup(annotations.get(index));
    if (!(annotation instanceof PDFDict)) continue;
    const flags = annotation.lookupMaybe(PDFName.of("F"), PDFNumber)?.asNumber() ?? 0;
    if (flags & HIDDEN || annotation.get(PDFName.of("Subtype")) === PDFName.of("Popup")) continue;
    const appearances = pdf.context.lookup(annotation.get(PDFName.of("AP")));
    let reference = appearances instanceof PDFDict ? appearances.get(PDFName.of("N")) : undefined;
    const states = pdf.context.lookup(reference);
    if (states instanceof PDFDict) reference = states.get(annotation.lookupMaybe(PDFName.of("AS"), PDFName) ?? PDFName.of("Off"));
    const form = pdf.context.lookup(reference);
    if (!(reference instanceof PDFRef) || !(form instanceof PDFStream)) continue;
    const box = numbers(form.dict.lookupMaybe(PDFName.of("BBox"), PDFArray));
    const place = numbers(annotation.lookupMaybe(PDFName.of("Rect"), PDFArray));
    if (box?.length !== 4 || place?.length !== 4) continue;
    const [a, b, c, d, e, f] = numbers(form.dict.lookupMaybe(PDFName.of("Matrix"), PDFArray)) ?? [1, 0, 0, 1, 0, 0];
    const corners = [[box[0], box[1]], [box[2], box[1]], [box[0], box[3]], [box[2], box[3]]]
      .map(([x, y]) => [a! * x! + c! * y! + e!, b! * x! + d! * y! + f!]);
    const xs = corners.map(([x]) => x!);
    const ys = corners.map(([, y]) => y!);
    const [left, bottom] = [Math.min(...xs), Math.min(...ys)];
    const [width, height] = [Math.max(...xs) - left, Math.max(...ys) - bottom];
    const [toLeft, toBottom] = [Math.min(place[0]!, place[2]!), Math.min(place[1]!, place[3]!)];
    const scaleX = width ? Math.abs(place[2]! - place[0]!) / width : 1;
    const scaleY = height ? Math.abs(place[3]! - place[1]!) / height : 1;
    form.dict.set(PDFName.of("Type"), PDFName.of("XObject"));
    form.dict.set(PDFName.of("Subtype"), PDFName.of("Form"));
    const name = page.node.newXObject("Mark", reference);
    page.pushOperators(
      pushGraphicsState(),
      concatTransformationMatrix(scaleX, 0, 0, scaleY, toLeft - left * scaleX, toBottom - bottom * scaleY),
      drawObject(name),
      popGraphicsState(),
    );
  }
}

function drawable(font: PDFFont, text: string): string {
  return [...text.replace(/\s+/g, " ")].map((letter) => {
    try {
      font.encodeText(letter);
      return letter;
    } catch {
      return "?";
    }
  }).join("");
}

export function wrapText(text: string, width: number, measure: (text: string) => number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ").filter(Boolean)) {
    const longer = line ? `${line} ${word}` : word;
    if (line && measure(longer) > width) {
      lines.push(line);
      line = word;
    } else line = longer;
  }
  if (line) lines.push(line);
  return lines;
}

/** A page as it is shown (turned), in a place of the sheet. */
function placePage(sheet: PDFPage, embedded: PDFEmbeddedPage, rotation: number, x: number, y: number, scale: number): void {
  const width = embedded.width * scale;
  const height = embedded.height * scale;
  const [left, bottom] = { 0: [x, y], 90: [x, y + width], 180: [x + width, y + height], 270: [x + height, y] }[rotation as 0 | 90 | 180 | 270] ?? [x, y];
  sheet.drawPage(embedded, { x: left!, y: bottom!, xScale: scale, yScale: scale, rotate: degrees(-rotation) });
}

/** Pages of a PDF arranged on sheets of paper, ready for a printer. */
export async function imposePdf(input: ImposePdfInput, onProgress?: PdfToolProgress): Promise<PdfToolResult> {
  const source = await loadPdf(input.source);
  const all = source.getPages();
  const pages = input.pages.filter((number) => all[number - 1]);
  if (pages.length === 0) throw new Error(say("No page to print", "Nenhuma página para imprimir"));
  const output = await PDFDocument.create();
  const font = await output.embedFont(StandardFonts.Helvetica);
  const measure = (text: string) => font.widthOfTextAtSize(text, NOTE_SIZE);
  for (const number of new Set(pages)) flattenAnnotations(source, all[number - 1]!);
  await source.flush();
  const [paperWidth, paperHeight] = PRINT_SIZES[input.paperSize];

  for (let at = 0; at < pages.length; at += input.perSheet) {
    onProgress?.((at / pages.length) * 0.9);
    const together = pages.slice(at, at + input.perSheet);
    const shown = together.map((number) => {
      const page = all[number - 1]!;
      const crop = page.getCropBox();
      const rotation = ((page.getRotation().angle % 360) + 360) % 360;
      return { number, page, crop, rotation, size: rotation % 180 ? [crop.height, crop.width] : [crop.width, crop.height] };
    });
    const wide = input.perSheet === 2 || (input.perSheet === 1 && shown[0]!.size[0]! > shown[0]!.size[1]!);
    const [width, height] = wide ? [paperHeight, paperWidth] : [paperWidth, paperHeight];
    const sheet = output.addPage([width, height]);
    if (input.gray) sheet.drawRectangle({ x: 0, y: 0, width, height, color: rgb(1, 1, 1) });
    const columns = input.perSheet === 1 ? 1 : 2;
    const rows = input.perSheet === 4 ? 2 : 1;
    const cellWidth = (width - MARGIN * 2 - GAP * (columns - 1)) / columns;
    const cellHeight = (height - MARGIN * 2 - GAP * (rows - 1)) / rows;

    for (const [index, item] of shown.entries()) {
      const left = MARGIN + (index % columns) * (cellWidth + GAP);
      const top = height - MARGIN - Math.floor(index / columns) * (cellHeight + GAP);
      const notes = (input.notes ?? []).filter((note) => note.page === item.number)
        .map((note) => ({ color: note.color, lines: wrapText(drawable(font, note.text), cellWidth - 12, measure) }));
      const wanted = notes.reduce((sum, note) => sum + note.lines.length, 0);
      const room = Math.min(wanted, Math.floor((cellHeight * NOTES_SHARE) / NOTE_LINE));
      const notesHeight = room > 0 ? room * NOTE_LINE + 8 : 0;

      const [pageWidth, pageHeight] = item.size as [number, number];
      const scale = Math.min(cellWidth / pageWidth, (cellHeight - notesHeight) / pageHeight);
      const [drawnWidth, drawnHeight] = [pageWidth * scale, pageHeight * scale];
      const freeAbove = notesHeight ? 0 : (cellHeight - drawnHeight) / 2;
      // A page without anything on it cannot be embedded, and needs not be.
      if (item.page.node.Contents()) {
        const { x, y, width: cropWidth, height: cropHeight } = item.crop;
        const embedded = await output.embedPage(item.page, { left: x, bottom: y, right: x + cropWidth, top: y + cropHeight });
        placePage(sheet, embedded, item.rotation, left + (cellWidth - drawnWidth) / 2, top - freeAbove - drawnHeight, scale);
      }

      let line = top - drawnHeight - NOTE_LINE;
      let written = 0;
      for (const note of notes) {
        const [r, g, b] = channels(note.color);
        for (const [part, text] of note.lines.entries()) {
          if (written >= room) break;
          written += 1;
          if (part === 0) sheet.drawRectangle({ x: left, y: line, width: 5, height: 5, color: rgb(r, g, b) });
          const cut = written === room && wanted > room;
          sheet.drawText(cut ? `${text} ...` : text, { x: left + 10, y: line, size: NOTE_SIZE, font, color: rgb(0.2, 0.2, 0.2) });
          line -= NOTE_LINE;
        }
      }
    }
    // Takes the colour of all under it, whatever the printer does.
    if (input.gray) {
      const name = sheet.node.newExtGState("Gray", output.context.obj({ Type: "ExtGState", BM: "Saturation" }));
      sheet.pushOperators(pushGraphicsState(), setGraphicsState(name));
      sheet.drawRectangle({ x: 0, y: 0, width, height, color: rgb(0.5, 0.5, 0.5) });
      sheet.pushOperators(popGraphicsState());
    }
  }
  const fileSize = await writeOutput(input.outputPath, await output.save());
  return { outputPath: input.outputPath, fileSize, pageCount: output.getPageCount() };
}
