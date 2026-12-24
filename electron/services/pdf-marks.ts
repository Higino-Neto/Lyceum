import {
  PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFOperator, PDFOperatorNames as Ops,
  PDFObject, PDFRef, PDFString, drawObject, popGraphicsState, pushGraphicsState, type PDFPage,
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
/** Layers of the marks saved over a book: "Lyceum marks 1a2b3c4d". */
const MARKS_LAYER = "Lyceum marks";
const MARKS_AUTHOR = "Lyceum";

const layerName = (layer: unknown): string => {
  const name = layer instanceof PDFDict ? layer.get(PDFName.of("Name")) : null;
  return name instanceof PDFString || name instanceof PDFHexString ? name.decodeText() : "";
};

/** Takes layers out of the list of the document, and says which they were. */
function dropLayers(pdf: PDFDocument, matches: (name: string) => boolean): PDFObject[] {
  const { context } = pdf;
  const properties = pdf.catalog.lookupMaybe(PDFName.of("OCProperties"), PDFDict);
  const layers = properties?.lookupMaybe(PDFName.of("OCGs"), PDFArray);
  const ours = layers?.asArray().filter((layer) => matches(layerName(context.lookup(layer)))) ?? [];
  if (properties && layers && ours.length > 0) {
    properties.set(PDFName.of("OCGs"), context.obj(layers.asArray().filter((layer) => !ours.includes(layer))));
  }
  return ours;
}

/** Marks saved in the file before, which are about to be written again. */
function removeMarks(pdf: PDFDocument, layer: string): void {
  const ours = dropLayers(pdf, (name) => name === `${MARKS_LAYER} ${layer}`);
  if (ours.length === 0) return;
  for (const page of pdf.getPages()) {
    const annotations = page.node.Annots();
    for (let index = (annotations?.size() ?? 0) - 1; index >= 0; index -= 1) {
      const annotation = pdf.context.lookup(annotations!.get(index));
      const own = annotation instanceof PDFDict ? annotation.get(PDFName.of("OC")) : undefined;
      if (own && ours.includes(own)) annotations!.remove(index);
    }
  }
}

/** What was printed by an earlier copy: gone, not covered. */
function removePaper(pdf: PDFDocument): void {
  const { context } = pdf;
  if (dropLayers(pdf, (name) => name.startsWith(PAPER_LAYER)).length === 0) return;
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

function addLayer(pdf: PDFDocument, name: string): PDFRef {
  const { context, catalog } = pdf;
  const layer = context.register(context.obj({ Type: "OCG", Name: PDFString.of(name) }));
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

type PageBox = [number, number, number, number];

const fillBox = (red: number, green: number, blue: number, box: PageBox) => [
  PDFOperator.of(Ops.NonStrokingColorRgb, [red, green, blue].map((value) => PDFNumber.of(value))),
  PDFOperator.of(Ops.AppendRectangle, box.map((value) => PDFNumber.of(value))),
  PDFOperator.of(Ops.FillNonZero),
];

const cropBox = (page: PDFPage): PageBox => {
  const { x, y, width, height } = page.getCropBox();
  return [x, y, width, height];
};

/** Blending needs something to blend with where the page has nothing. */
function layWhite(pdf: PDFDocument, page: PDFPage): void {
  const { context } = pdf;
  page.node.normalize();
  const contents = page.node.Contents();
  const white = context.register(context.contentStream([
    PDFOperator.of(Ops.PushGraphicsState),
    ...fillBox(1, 1, 1, cropBox(page)),
    PDFOperator.of(Ops.PopGraphicsState),
  ]));
  if (contents instanceof PDFArray) contents.insert(0, white);
  else page.node.set(PDFName.of("Contents"), context.obj([white]));
}

/** Fills laid one after the other over a page, each with its way of blending. */
function overlay(pdf: PDFDocument, fills: { blend: string; color: [number, number, number] }[], extra: { OC?: PDFRef } = {}): (box: PageBox) => PDFRef {
  const { context } = pdf;
  const objects = new Map<string, PDFRef>();
  return (box) => {
    const key = box.join(" ");
    let object = objects.get(key);
    if (!object) {
      object = context.register(context.formXObject(fills.flatMap(({ blend, color }) => [
        PDFOperator.of(Ops.SetGraphicsStateParams, [PDFName.of(blend)]),
        ...fillBox(...color, box),
      ]), {
        BBox: context.obj([box[0], box[1], box[0] + box[2], box[1] + box[3]]),
        Resources: { ExtGState: Object.fromEntries(fills.map(({ blend }) => [blend, { Type: "ExtGState", BM: blend }])) },
        ...extra,
      }));
      objects.set(key, object);
    }
    return object;
  };
}

const layOver = (page: PDFPage, name: string, object: PDFRef) =>
  page.pushOperators(pushGraphicsState(), drawObject(page.node.newXObject(name, object)), popGraphicsState());

/** Turns the colour of the pages to white, and what is on them with it. */
function paperBleach(pdf: PDFDocument, { color, dark }: NonNullable<MarkPdfInput["bleach"]>): (page: PDFPage) => void {
  const paper = channels(color);
  // Dodging divides by what the colour lacks: the paper itself becomes white.
  const over = overlay(pdf, dark
    ? [{ blend: "Difference", color: [1, 1, 1] }, { blend: "ColorDodge", color: paper }]
    : [{ blend: "ColorDodge", color: paper.map((value) => 1 - value) as [number, number, number] }]);
  return (page) => {
    layWhite(pdf, page);
    layOver(page, "LyceumWhite", over(cropBox(page)));
  };
}

/**
 * The colour of the paper, printed under and over what the pages have. It is a
 * layer of the document, so that Lyceum can show the pages without it again.
 */
function paperPrinter(pdf: PDFDocument, { color, dark }: NonNullable<MarkPdfInput["paper"]>): (page: PDFPage) => void {
  const tint = channels(color);
  const over = overlay(pdf, dark
    ? [{ blend: "Difference", color: [1, 1, 1] }, { blend: "Lighten", color: tint }]
    : [{ blend: "Multiply", color: tint }], { OC: addLayer(pdf, `${PAPER_LAYER} ${color}`) });
  return (page) => {
    layWhite(pdf, page);
    layOver(page, PAPER_OBJECT, over(cropBox(page)));
  };
}

/** A highlight any PDF reader knows as one, with its note inside. */
function addHighlight(pdf: PDFDocument, page: PDFPage, boxes: Box[], color: string, note: string | undefined, dark: boolean, layer?: PDFRef): void {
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
    ...(layer ? { OC: layer, T: PDFString.of(MARKS_AUTHOR) } : {}),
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
  if (input.dropLayer) removeMarks(pdf, input.dropLayer);
  if (input.paper !== undefined) removePaper(pdf);
  if (input.bleach) pages.forEach(paperBleach(pdf, input.bleach));
  if (input.paper) {
    const printPaper = paperPrinter(pdf, input.paper);
    for (const [index, page] of pages.entries()) {
      if (index % 25 === 0) onProgress?.((index / pages.length) * 0.8);
      printPaper(page);
    }
  }
  const layer = input.marksLayer && input.marks.length > 0 ? addLayer(pdf, `${MARKS_LAYER} ${input.marksLayer}`) : undefined;
  for (const mark of input.marks) {
    const page = pages[mark.page - 1];
    if (!page || mark.rects.length === 0) continue;
    const crop = page.getCropBox();
    const boxes = mark.rects.map((rect) => toPageBox(rect, crop, page.getRotation().angle));
    addHighlight(pdf, page, boxes, mark.color, mark.note, input.paper?.dark ?? false, layer);
  }
  onProgress?.(0.9);
  const fileSize = await writeOutput(input.outputPath, await pdf.save());
  return { outputPath: input.outputPath, fileSize, pageCount: pages.length };
}
