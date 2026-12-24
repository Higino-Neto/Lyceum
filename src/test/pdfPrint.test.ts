// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PDFDict, PDFDocument, PDFName, degrees } from "pdf-lib";

vi.mock("electron", () => ({ default: { app: {}, shell: {} } }));

import { duplexEdge, sheetsNeeded } from "../core/pdf/print";
import { lpArguments } from "../../electron/handlers/print.handler";
import { fileManagerCommand } from "../../electron/services/show-in-folder";
import { markPdf } from "../../electron/services/pdf-marks";
import { imposePdf, wrapText } from "../../electron/services/pdf-print";
import type { PrintBookRequest } from "../../electron/services/print-types";

let folder = "";
let source = "";
beforeAll(async () => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "lyceum-print-test-"));
  source = path.join(folder, "book.pdf");
  const pdf = await PDFDocument.create();
  for (let index = 0; index < 5; index += 1) pdf.addPage([300, 400]).drawText(`Page ${index + 1}`, { x: 40, y: 300 });
  pdf.getPages()[1]!.setRotation(degrees(90));
  fs.writeFileSync(source, await pdf.save());
});
afterAll(() => fs.rmSync(folder, { recursive: true, force: true }));

const open = async (file: string) => PDFDocument.load(fs.readFileSync(file));
const layers = (pdf: PDFDocument) => {
  const properties = pdf.catalog.lookupMaybe(PDFName.of("OCProperties"), PDFDict);
  return String(properties?.get(PDFName.of("OCGs")) ?? "[ ]").match(/\d+ 0 R/g)?.length ?? 0;
};

describe("printing a book", () => {
  it("counts sheets and says which edge they turn on", () => {
    expect(sheetsNeeded(284, 2, "book")).toBe(71);
    expect(sheetsNeeded(5, 4, "none")).toBe(2);
    expect([duplexEdge("none", 1), duplexEdge("book", 1), duplexEdge("book", 2), duplexEdge("notepad", 4)]).toEqual([null, "long", "short", "short"]);
  });

  it("arranges pages on sheets, with marks and notes", async () => {
    const marked = path.join(folder, "marked.pdf");
    const mark = { page: 1, color: "#eab308", rects: [{ left: 0.1, top: 0.1, width: 0.4, height: 0.05 }] };
    await markPdf({ source, outputPath: marked, marks: [mark] });
    const outputPath = path.join(folder, "sheets.pdf");
    const result = await imposePdf({
      source: marked, outputPath, pages: [1, 2, 3, 4, 5], perSheet: 2, paperSize: "a4", gray: true,
      notes: [{ page: 1, color: "#eab308", text: "Uma nota à margem → longa ".repeat(30) }],
    });
    expect(result.pageCount).toBe(3);
    const size = (await open(outputPath)).getPage(0).getSize();
    expect(Math.round(size.width)).toBe(842);
  });

  it("prints the paper as a layer that can be replaced and removed", async () => {
    const [sepia, dark, plain] = ["sepia", "dark", "plain"].map((name) => path.join(folder, `${name}.pdf`)) as [string, string, string];
    await markPdf({ source, outputPath: sepia, marks: [], paper: { color: "#f6eedc", dark: false } });
    await markPdf({ source: sepia, outputPath: dark, marks: [], paper: { color: "#1d1d20", dark: true } });
    await markPdf({ source: dark, outputPath: plain, marks: [], paper: null });
    expect([layers(await open(sepia)), layers(await open(dark)), layers(await open(plain))]).toEqual([1, 1, 0]);
  });

  it("wraps notes by width", () => {
    expect(wrapText("one two three", 7, (text) => text.length)).toEqual(["one two", "three"]);
  });

  it("tells CUPS what was chosen", () => {
    const request = { printer: "Office", copies: 2, title: "Book", duplex: "book", perSheet: 1, paperSize: "a5", gray: true } as PrintBookRequest;
    expect(lpArguments(request, "/tmp/x.pdf")).toEqual([
      "-d", "Office", "-n", "2", "-t", "Book", "-o", "sides=two-sided-long-edge", "-o", "media=A5", "-o", "print-color-mode=monochrome", "--", "/tmp/x.pdf",
    ]);
  });
});

it("starts the file manager of the system with the file selected", () => {
  expect(fileManagerCommand("org.gnome.Nautilus.desktop\n", "/a/b c.pdf")).toEqual(["nautilus", ["--select", "/a/b c.pdf"]]);
  expect(fileManagerCommand("unknown.desktop", "/a")).toBeNull();
});
