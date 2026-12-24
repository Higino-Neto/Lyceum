import {
  BlendMode, PDFArray, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFOperator, PDFOperatorNames as Ops,
  PDFString, rgb, type PDFPage,
} from "pdf-lib";
import type { MarkPdfInput, MarkRect, PdfToolResult } from "./pdf-tools-types";
import { loadPdf, writeOutput, type PdfToolProgress } from "./pdf-tools";

interface Box { x: number; y: number; width: number; height: number }

const HIGHLIGHT_STRENGTH = 0.45;

function channels(color: string): [number, number, number] {
  const value = /^#([0-9a-f]{6})$/i.exec(color)?.[1];
  if (!value) throw new Error(`Cor invalida: ${color}`);
  return [0, 2, 4].map((at) => parseInt(value.slice(at, at + 2), 16) / 255) as [number, number, number];
}

const clamp = (value: number) => Math.max(0, Math.min(1, Number(value) || 0));

/** From fractions of the page as shown (turned) to the page's own points. */
export function toPageBox(rect: MarkRect, crop: Box, rotation: number): Box {
  const [left, top] = [clamp(rect.left), clamp(rect.top)];
  const [right, bottom] = [clamp(rect.left + rect.width), clamp(rect.top + rect.height)];
  const [x1, x2, y1, y2] = {
    0: [left, right, 1 - bottom, 1 - top],
    90: [top, bottom, left, right],
    180: [1 - right, 1 - left, top, bottom],
    270: [1 - bottom, 1 - top, 1 - right, 1 - left],
  }[(((rotation % 360) + 360) % 360) as 0 | 90 | 180 | 270] ?? [left, right, 1 - bottom, 1 - top];
  return { x: crop.x + x1! * crop.width, y: crop.y + y1! * crop.height, width: (x2! - x1!) * crop.width, height: (y2! - y1!) * crop.height };
}

/** The colour of the paper, printed under and over what the page has. */
function printPaper(pdf: PDFDocument, page: PDFPage, { color, dark }: NonNullable<MarkPdfInput["paper"]>): void {
  const box = page.getCropBox();
  const [r, g, b] = channels(color);
  // Blending needs something to blend with where the page has nothing.
  page.node.normalize();
  const contents = page.node.Contents();
  const white = pdf.context.register(pdf.context.contentStream([
    PDFOperator.of(Ops.PushGraphicsState),
    PDFOperator.of(Ops.NonStrokingColorRgb, [PDFNumber.of(1), PDFNumber.of(1), PDFNumber.of(1)]),
    PDFOperator.of(Ops.AppendRectangle, [box.x, box.y, box.width, box.height].map((value) => PDFNumber.of(value))),
    PDFOperator.of(Ops.FillNonZero),
    PDFOperator.of(Ops.PopGraphicsState),
  ]));
  if (contents instanceof PDFArray) contents.insert(0, white);
  else page.node.set(PDFName.of("Contents"), pdf.context.obj([white]));
  if (dark) page.drawRectangle({ ...box, color: rgb(1, 1, 1), blendMode: BlendMode.Difference });
  page.drawRectangle({ ...box, color: rgb(r, g, b), blendMode: dark ? BlendMode.Lighten : BlendMode.Multiply });
}

/** A highlight any PDF reader knows as one, with its note inside. */
function addHighlight(pdf: PDFDocument, page: PDFPage, boxes: Box[], color: string, note: string | undefined, dark: boolean): void {
  const { context } = pdf;
  const [r, g, b] = channels(color);
  const left = Math.min(...boxes.map((box) => box.x));
  const bottom = Math.min(...boxes.map((box) => box.y));
  const right = Math.max(...boxes.map((box) => box.x + box.width));
  const top = Math.max(...boxes.map((box) => box.y + box.height));
  const number = (value: number) => PDFNumber.of(Math.round(value * 100) / 100);
  const appearance = context.register(context.formXObject([
    PDFOperator.of(Ops.SetGraphicsStateParams, [PDFName.of("G")]),
    PDFOperator.of(Ops.NonStrokingColorRgb, [number(r), number(g), number(b)]),
    ...boxes.flatMap((box) => [
      PDFOperator.of(Ops.AppendRectangle, [box.x, box.y, box.width, box.height].map(number)),
      PDFOperator.of(Ops.FillNonZero),
    ]),
  ], {
    BBox: context.obj([left, bottom, right, top]),
    Resources: { ExtGState: { G: { Type: "ExtGState", ca: HIGHLIGHT_STRENGTH, BM: dark ? "Screen" : "Multiply" } } },
    Group: { S: "Transparency" },
  }));
  const annotation = context.obj({
    Type: "Annot",
    Subtype: "Highlight",
    Rect: [left, bottom, right, top],
    QuadPoints: boxes.flatMap(({ x, y, width, height }) => [x, y + height, x + width, y + height, x, y, x + width, y]),
    C: [r, g, b],
    CA: HIGHLIGHT_STRENGTH,
    F: 4,
    P: page.ref,
    AP: { N: appearance },
    M: PDFString.fromDate(new Date()),
    ...(note ? { Contents: PDFHexString.fromText(note) } : {}),
  });
  page.node.addAnnot(context.register(annotation));
}

/** A copy of a PDF with the reader's marks and paper printed in it. */
export async function markPdf(input: MarkPdfInput, onProgress?: PdfToolProgress): Promise<PdfToolResult> {
  const pdf = await loadPdf(input.source);
  const pages = pdf.getPages();
  if (input.title?.trim()) pdf.setTitle(input.title.trim(), { showInWindowTitleBar: true });
  if (input.author?.trim()) pdf.setAuthor(input.author.trim());
  pdf.setModificationDate(new Date());
  if (input.paper) {
    for (const [index, page] of pages.entries()) {
      if (index % 25 === 0) onProgress?.((index / pages.length) * 0.8);
      printPaper(pdf, page, input.paper);
    }
  }
  for (const mark of input.marks) {
    const page = pages[mark.page - 1];
    if (!page || mark.rects.length === 0) continue;
    const crop = page.getCropBox();
    const boxes = mark.rects.map((rect) => toPageBox(rect, crop, page.getRotation().angle));
    addHighlight(pdf, page, boxes, mark.color, mark.note, input.paper?.dark ?? false);
  }
  onProgress?.(0.9);
  const fileSize = await writeOutput(input.outputPath, await pdf.save());
  return { outputPath: input.outputPath, fileSize, pageCount: pages.length };
}
