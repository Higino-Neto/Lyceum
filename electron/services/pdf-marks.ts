import {
  PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFOperator, PDFOperatorNames as Ops,
  PDFRef, PDFString, drawObject, popGraphicsState, pushGraphicsState, type PDFPage,
} from "pdf-lib";
import type { MarkPdfInput, MarkRect, PdfToolResult } from "./pdf-tools-types";
import { loadPdf, writeOutput, type PdfToolProgress } from "./pdf-tools";

interface Box { x: number; y: number; width: number; height: number }

const HIGHLIGHT_STRENGTH = 0.45;

export function channels(color: string): [number, number, number] {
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

/** Layers of the paper Lyceum prints, by name: "Lyceum paper #f6eedc". */
const PAPER_LAYER = "Lyceum paper";
const PAPER_OBJECT = "LyceumPaper";

const layerName = (layer: unknown): string => {
  const name = layer instanceof PDFDict ? layer.get(PDFName.of("Name")) : null;
  return name instanceof PDFString || name instanceof PDFHexString ? name.decodeText() : "";
};

/** What was printed by an earlier copy: gone, not covered. */
function removePaper(pdf: PDFDocument): void {
  const { context } = pdf;
  const properties = pdf.catalog.lookupMaybe(PDFName.of("OCProperties"), PDFDict);
  const layers = properties?.lookupMaybe(PDFName.of("OCGs"), PDFArray);
  const ours = layers?.asArray().filter((layer) => layerName(context.lookup(layer)).startsWith(PAPER_LAYER)) ?? [];
  if (!properties || !layers || ours.length === 0) return;
  properties.set(PDFName.of("OCGs"), context.obj(layers.asArray().filter((layer) => !ours.includes(layer))));
  const emptied = new Set<string>();
  for (const page of pdf.getPages()) {
    const objects = page.node.Resources()?.lookupMaybe(PDFName.of("XObject"), PDFDict);
    for (const [name, reference] of objects?.entries() ?? []) {
      if (!name.decodeText().startsWith(PAPER_OBJECT) || !(reference instanceof PDFRef) || emptied.has(reference.tag)) continue;
      emptied.add(reference.tag);
      context.assign(reference, context.formXObject([], { BBox: context.obj([0, 0, 1, 1]) }));
    }
  }
}

function addPaperLayer(pdf: PDFDocument, color: string): PDFRef {
  const { context, catalog } = pdf;
  const layer = context.register(context.obj({ Type: "OCG", Name: PDFString.of(`${PAPER_LAYER} ${color}`) }));
  let properties = catalog.lookupMaybe(PDFName.of("OCProperties"), PDFDict);
  if (!properties) {
    properties = context.obj({ OCGs: [], D: { Order: [] } });
    catalog.set(PDFName.of("OCProperties"), properties);
  }
  const layers = properties.lookupMaybe(PDFName.of("OCGs"), PDFArray);
  if (layers) layers.push(layer);
  else properties.set(PDFName.of("OCGs"), context.obj([layer]));
  return layer;
}

/**
 * The colour of the paper, printed under and over what the pages have. It is a
 * layer of the document, so that Lyceum can show the pages without it again.
 */
function paperPrinter(pdf: PDFDocument, { color, dark }: NonNullable<MarkPdfInput["paper"]>): (page: PDFPage) => void {
  const { context } = pdf;
  const [r, g, b] = channels(color);
  const layer = addPaperLayer(pdf, color);
  const objects = new Map<string, PDFRef>();
  const fill = (red: number, green: number, blue: number, box: number[]) => [
    PDFOperator.of(Ops.NonStrokingColorRgb, [red, green, blue].map((value) => PDFNumber.of(value))),
    PDFOperator.of(Ops.AppendRectangle, box.map((value) => PDFNumber.of(value))),
    PDFOperator.of(Ops.FillNonZero),
  ];
  const over = (box: number[]): PDFRef => {
    const key = box.join(" ");
    let object = objects.get(key);
    if (!object) {
      object = context.register(context.formXObject([
        ...(dark ? [PDFOperator.of(Ops.SetGraphicsStateParams, [PDFName.of("Turn")]), ...fill(1, 1, 1, box)] : []),
        PDFOperator.of(Ops.SetGraphicsStateParams, [PDFName.of("Tint")]),
        ...fill(r, g, b, box),
      ], {
        BBox: context.obj([box[0]!, box[1]!, box[0]! + box[2]!, box[1]! + box[3]!]),
        Resources: { ExtGState: { Turn: { Type: "ExtGState", BM: "Difference" }, Tint: { Type: "ExtGState", BM: dark ? "Lighten" : "Multiply" } } },
        OC: layer,
      }));
      objects.set(key, object);
    }
    return object;
  };
  return (page) => {
    const { x, y, width, height } = page.getCropBox();
    const box = [x, y, width, height];
    // Blending needs something to blend with where the page has nothing.
    page.node.normalize();
    const contents = page.node.Contents();
    const white = context.register(context.contentStream([
      PDFOperator.of(Ops.PushGraphicsState),
      ...fill(1, 1, 1, box),
      PDFOperator.of(Ops.PopGraphicsState),
    ]));
    if (contents instanceof PDFArray) contents.insert(0, white);
    else page.node.set(PDFName.of("Contents"), context.obj([white]));
    page.pushOperators(pushGraphicsState(), drawObject(page.node.newXObject(PAPER_OBJECT, over(box))), popGraphicsState());
  };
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
  if (input.paper !== undefined) removePaper(pdf);
  if (input.paper) {
    const printPaper = paperPrinter(pdf, input.paper);
    for (const [index, page] of pages.entries()) {
      if (index % 25 === 0) onProgress?.((index / pages.length) * 0.8);
      printPaper(page);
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
