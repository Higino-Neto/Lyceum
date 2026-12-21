import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { convertFile, conversionRoute } from "../lib/lyceum/headless/convertFile";
import { findNextEngine, nextEngineFallbackWarning, nextEngineLimit, requiresNextEngine } from "../lib/lyceum/conversion/nextEngine";
import { DEFAULT_CONVERSION_OPTIONS } from "../lib/lyceum/conversion/defaults";
import { usualCharsPerPage } from "../lib/lyceum/pagination/pageAnchors";

const next = { ...DEFAULT_CONVERSION_OPTIONS, engine: "next" as const };

describe("choice of converter", () => {
  it("covers EPUB and PDF with the default options", () => {
    for (const source of ["epub", "pdf"] as const) {
      for (const target of ["epub", "pdf", "azw3"] as const) expect(nextEngineLimit(source, target, next)).toBeNull();
    }
    expect(nextEngineLimit("cbr", "epub", next)).toBe("CBR to EPUB");
    expect(nextEngineLimit("epub", "kfx", next)).toBe("EPUB to KFX");
  });

  it("leaves options it does not have to the current converter", () => {
    expect(nextEngineLimit("epub", "azw3", { ...next, imagePreset: "custom" })).toBe("the option imagePreset");
    expect(nextEngineLimit("pdf", "azw3", { ...next, epubLayout: "fixed-layout" })).toBe("fixed-layout pages");
    expect(nextEngineLimit("epub", "azw3", { ...next, pageNumbers: "estimate" })).toBe("this choice of page numbers");
    // An option of another format changes nothing.
    expect(nextEngineLimit("epub", "azw3", { ...next, pdfLineHeight: 2 })).toBeNull();
    expect(nextEngineFallbackWarning("cbr", "epub", next)).toContain("CBR to EPUB");
  });

  it("takes what no other converter does, whatever the setting", () => {
    expect(requiresNextEngine("md", "epub")).toBe(true);
    expect(requiresNextEngine("epub", "fb2")).toBe(true);
    expect(requiresNextEngine("epub", "kepub")).toBe(true);
    expect(requiresNextEngine("epub", "azw3")).toBe(false);
  });

  it("is off unless asked for", () => {
    expect(conversionRoute("epub", "pdf", DEFAULT_CONVERSION_OPTIONS)).toBe("chromium-html");
    expect(nextEngineFallbackWarning("docx", "epub", DEFAULT_CONVERSION_OPTIONS)).toBeNull();
  });
});

describe("usual characters on a printed page", () => {
  it("grows with the length of the book", () => {
    expect(usualCharsPerPage(0)).toBe(1250);
    expect(usualCharsPerPage(300_000)).toBe(1250);
    expect(usualCharsPerPage(600_000)).toBe(1625);
    expect(usualCharsPerPage(5_000_000)).toBe(2050);
  });
});

// The converter itself is not versioned: these run where it was built.
describe.skipIf(!findNextEngine())("new converter", () => {
  let folder: string;
  let book: string;

  beforeAll(async () => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "lyceum-next-"));
    book = path.join(folder, "book.epub");
    const zip = new JSZip();
    zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
    zip.file("META-INF/container.xml", `<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`);
    zip.file("book.opf", `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:x:1</dc:identifier><dc:title>Old title</dc:title><dc:language>en</dc:language></metadata><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><item id="n" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/></spine></package>`);
    zip.file("nav.xhtml", `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>n</title></head><body><nav epub:type="toc"><ol><li><a href="a.xhtml">One</a></li></ol></nav></body></html>`);
    zip.file("a.xhtml", `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>a</title></head><body><h1>One</h1>${"<p>The quick brown fox jumps over the lazy dog.</p>".repeat(400)}</body></html>`);
    fs.writeFileSync(book, await zip.generateAsync({ type: "nodebuffer" }));
  });

  afterAll(() => fs.rmSync(folder, { recursive: true, force: true }));

  it("makes an AZW3 with the pages of the printed edition next to it", async () => {
    const outputPath = path.join(folder, "book.azw3");
    const result = await convertFile({
      inputPath: book,
      outputPath,
      metadata: { title: "New title", author: "Ana; Bia" },
      conversionOptions: { ...next, printPageCount: 37 },
    });
    expect(result.exportReport.stats).toMatchObject({ engine: "next", pageCount: 37 });
    expect(fs.existsSync(path.join(folder, "book.apnx"))).toBe(true);
    const file = fs.readFileSync(outputPath).toString("latin1");
    expect(file).toContain("New title");
    expect(file).toContain("Bia");
  });

  it("makes a PDF without a browser", async () => {
    const outputPath = path.join(folder, "book.pdf");
    const result = await convertFile({ inputPath: book, outputPath, conversionOptions: next });
    expect(result.route).toBe("pipeline");
    expect(result.pageCount).toBeGreaterThan(5);
  });

  it("writes and reads formats only it knows, with the current converter chosen", async () => {
    const fb2 = path.join(folder, "book.fb2");
    const written = await convertFile({ inputPath: book, outputPath: fb2, conversionOptions: DEFAULT_CONVERSION_OPTIONS });
    expect(written.exportReport.stats).toMatchObject({ engine: "next" });
    expect(fs.readFileSync(fb2, "utf8")).toContain("<FictionBook");

    const notes = path.join(folder, "notes.md");
    fs.writeFileSync(notes, "# Notes\n\nSome *words* here.\n");
    const epub = path.join(folder, "notes.epub");
    const read = await convertFile({ inputPath: notes, outputPath: epub, conversionOptions: DEFAULT_CONVERSION_OPTIONS });
    expect(read.exportReport.stats).toMatchObject({ engine: "next" });
    expect(fs.readFileSync(epub).subarray(0, 2).toString()).toBe("PK");
  });
});
