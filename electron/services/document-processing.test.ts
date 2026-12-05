// @vitest-environment node

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import AdmZip from "adm-zip";
import { afterEach, describe, expect, it } from "vitest";
import sharp from "sharp";
import {
  findDocxCoverImage,
  findThumbnailByHash,
  formatPdfDate,
  getDocxPageCount,
  getEpubChapterCount,
} from "./document-processing";
import { buildDocx, inlineImage, p } from "../../src/test/helpers/docxBuilder";

let tempDir: string | null = null;

function makeTempDir() {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "lyceum-document-processing-"));
  return tempDir;
}

afterEach(() => {
  if (tempDir) {
    fs.rmSync(tempDir, { recursive: true, force: true });
    tempDir = null;
  }
});

describe("document processing helpers", () => {
  it("normalizes PDF metadata dates", () => {
    expect(formatPdfDate(undefined)).toBeUndefined();
    expect(formatPdfDate("D:20240102030405")).toBe("2024-01-02T03:04:05");
    expect(formatPdfDate("D:2024")).toBe("2024-01-01T00:00:00");
    expect(formatPdfDate("not-a-pdf-date")).toBe("not-a-pdf-date");
  });

  it("finds an existing thumbnail by hash", () => {
    const dir = makeTempDir();
    const thumbnailPath = path.join(dir, "abc123-thumb.webp");
    fs.writeFileSync(thumbnailPath, "");
    fs.writeFileSync(path.join(dir, "other-thumb.webp"), "");

    expect(findThumbnailByHash(dir, "abc123")).toBe(thumbnailPath);
    expect(findThumbnailByHash(dir, "missing")).toBeNull();
  });

  it("counts EPUB html chapters", async () => {
    const dir = makeTempDir();
    const epubPath = path.join(dir, "book.epub");
    const zip = new AdmZip();
    zip.addFile("OPS/chapter-1.xhtml", Buffer.from("<html></html>"));
    zip.addFile("OPS/chapter-2.html", Buffer.from("<html></html>"));
    zip.addFile("OPS/image.jpg", Buffer.from(""));
    zip.writeZip(epubPath);

    await expect(getEpubChapterCount(epubPath)).resolves.toBe(2);
  });
});

describe("DOCX library helpers", () => {
  const png = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: "#336699" } }).png().toBuffer();
  const write = (bytes: Uint8Array) => {
    const file = path.join(makeTempDir(), "doc.docx");
    fs.writeFileSync(file, bytes);
    return file;
  };
  const imageRel = [{ id: "rImg", type: "image", target: "media/cover.png" }];

  it("uses Word's saved thumbnail first", async () => {
    const thumbnail = await png(120, 160);
    const file = write(await buildDocx({ body: p("Texto"), parts: { "docProps/thumbnail.png": thumbnail } }));
    expect((await findDocxCoverImage(file))?.equals(thumbnail)).toBe(true);
  });

  it("takes a big picture that opens the document as its cover, never a figure after the text", async () => {
    const cover = await png(600, 900);
    const coverFirst = write(await buildDocx({ body: `<w:p>${inlineImage("rImg", 5_000_000, 7_500_000)}</w:p>${p("Capítulo 1")}`, rels: imageRel, parts: { "word/media/cover.png": cover } }));
    expect((await findDocxCoverImage(coverFirst))?.equals(cover)).toBe(true);

    const figureLater = write(await buildDocx({ body: `${p("Um parágrafo longo de introdução que vem antes da figura e conta mais de cento e vinte letras, como num relatório comum, com mais uma frase para passar do limite.")}<w:p>${inlineImage("rImg", 5_000_000, 7_500_000)}</w:p>`, rels: imageRel, parts: { "word/media/cover.png": cover } }));
    expect(await findDocxCoverImage(figureLater)).toBeNull();

    const logo = write(await buildDocx({ body: `<w:p>${inlineImage("rImg", 900_000, 300_000)}</w:p>${p("Relatório")}`, rels: imageRel, parts: { "word/media/cover.png": await png(400, 120) } }));
    expect(await findDocxCoverImage(logo)).toBeNull();
  });

  it("reads Word's page count, or estimates it from the words", async () => {
    expect(await getDocxPageCount(write(await buildDocx({ body: p("x"), app: { pages: 12 } })))).toBe(12);
    expect(await getDocxPageCount(write(await buildDocx({ body: p("x"), app: { words: 3000 } })))).toBe(10);
    expect(await getDocxPageCount(write(await buildDocx({ body: p("palavra ".repeat(900)) })))).toBe(3);
  });
});
