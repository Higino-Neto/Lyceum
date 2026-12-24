import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PDFArray, PDFDocument, PDFHexString, PDFName, degrees } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { markPdf, toPageBox } from "./pdf-marks";

const crop = { x: 10, y: 20, width: 200, height: 400 };

describe("marks printed in a PDF", () => {
  let dir = "";
  beforeAll(async () => { dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "lyceum-marks-")); });
  afterAll(() => fs.promises.rm(dir, { recursive: true, force: true }));

  it("puts a box where it is seen, whichever way the page is turned", () => {
    const seen = { left: 0, top: 0, width: 0.5, height: 0.1 };
    const box = (rotation: number) => Object.fromEntries(Object.entries(toPageBox(seen, crop, rotation)).map(([key, value]) => [key, Math.round(value)]));
    expect(box(0)).toEqual({ x: 10, y: 380, width: 100, height: 40 });
    // Turned clockwise, the bottom left corner of the page is seen at the top left.
    expect(box(90)).toEqual({ x: 10, y: 20, width: 20, height: 200 });
    expect(box(180)).toEqual({ x: 110, y: 20, width: 100, height: 40 });
    expect(box(270)).toEqual({ x: 190, y: 220, width: 20, height: 200 });
  });

  it("saves highlights other readers understand, and leaves the original alone", async () => {
    const source = path.join(dir, "in.pdf");
    const pdf = await PDFDocument.create();
    pdf.addPage([200, 400]).drawText("texto");
    pdf.addPage([200, 400]).setRotation(degrees(90));
    await fs.promises.writeFile(source, await pdf.save());
    const before = await fs.promises.readFile(source);
    const outputPath = path.join(dir, "out.pdf");
    const rects = [{ left: 0.1, top: 0.1, width: 0.5, height: 0.05 }];
    await markPdf({
      source, outputPath, title: "Cópia",
      marks: [{ page: 1, color: "#eab308", rects, note: "Uma nota — ção" }, { page: 2, color: "#3b82f6", rects }, { page: 9, color: "#3b82f6", rects }],
      paper: { color: "#1d1d20", dark: true },
    });
    const copy = await PDFDocument.load(await fs.promises.readFile(outputPath));
    expect(copy.getTitle()).toBe("Cópia");
    const annotations = copy.getPages().map((page) => page.node.Annots() as PDFArray);
    expect(annotations.map((list) => list.size())).toEqual([1, 1]);
    const first = annotations[0]!.lookup(0) as unknown as Map<PDFName, unknown> & { lookup: (name: PDFName) => unknown };
    expect(String(first.lookup(PDFName.of("Subtype")))).toBe("/Highlight");
    expect((first.lookup(PDFName.of("Contents")) as PDFHexString).decodeText()).toBe("Uma nota — ção");
    expect((await fs.promises.readFile(source)).equals(before)).toBe(true);
  });

  it("saves the marks of a book again in place of those saved before", async () => {
    const source = path.join(dir, "book.pdf");
    const pdf = await PDFDocument.create();
    pdf.addPage([200, 400]);
    await fs.promises.writeFile(source, await pdf.save());
    const [first, second] = [path.join(dir, "first.pdf"), path.join(dir, "second.pdf")];
    const mark = { page: 1, color: "#eab308", rects: [{ left: 0.1, top: 0.1, width: 0.5, height: 0.05 }] };
    await markPdf({ source, outputPath: first, marks: [mark, mark], marksLayer: "aaaa" });
    await markPdf({ source: first, outputPath: second, marks: [mark], dropLayer: "aaaa", marksLayer: "bbbb", bleach: { color: "#f6eedc", dark: false } });
    const count = async (file: string) => (await PDFDocument.load(await fs.promises.readFile(file))).getPage(0).node.Annots()?.size();
    expect([await count(first), await count(second)]).toEqual([2, 1]);
  });
});
