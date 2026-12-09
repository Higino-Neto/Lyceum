import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { afterEach, describe, expect, it } from "vitest";
import { convertViaLyceum, readLyceumPackage } from "../lib/lyceum";
import { splitLargeChapters } from "../lib/lyceum/structure/splitChapters";
import { buildTextualContent } from "../lib/lyceum/textual";
import type { LyceumTextualChapter } from "../lib/lyceum/schema/types";

const tempRoots: string[] = [];
afterEach(() => tempRoots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

const PARAGRAPH = "The traveller walked along the quiet road past the old mill and the river. ".repeat(12);

function xhtml(body: string) {
  return `<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml"><head><title>T</title></head><body>${body}</body></html>`;
}

function chapter(id: string, href: string, body: string): LyceumTextualChapter {
  return { id, href, title: id, xhtml: xhtml(body), mediaType: "application/xhtml+xml" };
}

describe("chapter splitting", () => {
  it("splits an oversized chapter at block boundaries and follows every reference", () => {
    const paragraphs = Array.from({ length: 40 }, (_, index) => `<p id="p${index}">${PARAGRAPH}</p>`).join("");
    const textual = buildTextualContent([
      chapter("c1", "text/c1.xhtml", `<div class="wrap" id="top">${paragraphs}<p><a href="#p0">back</a> <a href="#p39">end</a></p></div>`),
      chapter("c2", "text/c2.xhtml", `<p><a href="c1.xhtml#p35">see</a> <a href="c1.xhtml">start</a> <a href="https://example.org/c1.xhtml#p35">web</a></p>`),
    ], {
      toc: [
        { id: "t1", href: "text/c1.xhtml", title: "One", level: 1 },
        { id: "t2", href: "text/c1.xhtml#p30", title: "Later", level: 2 },
        { id: "t3", href: "text/c2.xhtml", title: "Two", level: 1 },
      ],
    });
    textual.pageMap = { source: "publisher", pages: [{ label: "7", href: "text/c1.xhtml", anchorId: "p38" }] };

    const result = splitLargeChapters(textual, { maxBytes: 8 * 1024 });
    const { chapters, toc, spine, pageMap } = result.textual;
    expect(result.splitChapters).toBe(1);
    expect(chapters.length).toBeGreaterThan(3);
    expect(chapters[0]!.href).toBe("text/c1.xhtml");
    expect(chapters[1]!.href).toBe("text/c1-part002.xhtml");
    expect(spine.map((item) => item.href)).toEqual(chapters.map((item) => item.href));
    for (const part of chapters.slice(0, -1)) {
      expect(Buffer.byteLength(part.xhtml)).toBeLessThan(10 * 1024);
      // The wrapper is kept around every part; its id only once.
      expect(part.xhtml).toContain('<div class="wrap"');
    }
    expect(chapters.filter((part) => part.xhtml.includes('id="top"'))).toHaveLength(1);

    const fileOf = (id: string) => chapters.find((part) => part.xhtml.includes(`id="${id}"`))!.href;
    const name = (href: string) => href.split("/").pop();
    expect(toc.find((item) => item.title === "Later")!.href).toBe(`${fileOf("p30")}#p30`);
    expect(toc.find((item) => item.title === "One")!.href).toBe("text/c1.xhtml");
    expect(pageMap!.pages[0]!.href).toBe(fileOf("p38"));
    const last = chapters.find((part) => part.xhtml.includes(">back<"))!;
    expect(last.xhtml).toContain(`href="${name(fileOf("p0"))}#p0"`);
    expect(last.xhtml).toContain('href="#p39"');
    const c2 = chapters.find((part) => part.id === "c2")!;
    expect(c2.xhtml).toContain(`href="${name(fileOf("p35"))}#p35"`);
    expect(c2.xhtml).toContain('href="c1.xhtml"');
    expect(c2.xhtml).toContain('href="https://example.org/c1.xhtml#p35"');
    // No text is lost.
    const words = (list: LyceumTextualChapter[]) => list.map((item) => item.xhtml.slice(item.xhtml.indexOf("<body")).replace(/<[^>]+>/g, " ")).join(" ").split(/\s+/).filter(Boolean).length;
    expect(words(chapters)).toBe(words(textual.chapters));
  });

  it("finds chapter headings inside a wrapper that also holds other content", () => {
    const textual = buildTextualContent([chapter("c1", "text/c1.xhtml",
      `<h1>Title</h1><div class="main" id="m"><h4>One</h4><p>${PARAGRAPH}</p><h4>Two</h4><p>${PARAGRAPH}</p><h4>Three</h4><p>${PARAGRAPH}</p></div><div class="colophon"><p>End.</p></div>`)], { toc: [] });
    const { chapters, toc } = splitLargeChapters(textual, { maxBytes: 0, splitAtHeadings: true, headingToc: true }).textual;
    expect(chapters).toHaveLength(4);
    expect(toc.map((item) => [item.title, item.level])).toEqual([["One", 1], ["Two", 1], ["Three", 1]]);
    for (const part of chapters.slice(1)) expect(part.xhtml).toContain('<div class="main"');
    expect(chapters.filter((part) => part.xhtml.includes('id="m"'))).toHaveLength(1);
    expect(chapters[3]!.xhtml).toContain("End.");
  });

  it("leaves small chapters alone", () => {
    const textual = buildTextualContent([chapter("c1", "text/c1.xhtml", `<p>${PARAGRAPH}</p>`)]);
    expect(splitLargeChapters(textual, { maxBytes: 260 * 1024 }).textual).toBe(textual);
  });

  it("splits a single-file HTML book at its chapter headings with a nested TOC", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lyceum-split-"));
    tempRoots.push(root);
    const body = ["One", "Two", "Three"].map((name) => (
      `<h1>Chapter ${name}</h1><p>${PARAGRAPH}</p><h2 id="s-${name}">Scene ${name}</h2><p>${PARAGRAPH}</p><p><a href="#s-One">first scene</a></p>`
    )).join("\n");
    const source = path.join(root, "book.html");
    fs.writeFileSync(source, `<!DOCTYPE html><html lang="en"><head><title>Book</title></head><body><p>Preface text.</p>${body}</body></html>`);
    const packageRoot = path.join(root, "book.lyceum");
    const outputPath = path.join(root, "book.epub");
    await convertViaLyceum({ sourcePath: source, sourceFormat: "html", targetFormat: "epub", packageRoot, outputPath });
    const pkg = readLyceumPackage(packageRoot);
    const textual = pkg.textual!;

    expect(textual.chapters).toHaveLength(4);
    expect(textual.toc.map((item) => [item.title, item.level])).toEqual([
      ["Chapter One", 1], ["Scene One", 2], ["Chapter Two", 1], ["Scene Two", 2], ["Chapter Three", 1], ["Scene Three", 2],
    ]);
    const sceneOne = textual.toc[1]!.href;
    expect(sceneOne).toBe(`${textual.chapters[1]!.href}#s-One`);
    // A link from chapter three to scene one now crosses files.
    expect(textual.chapters[3]!.xhtml).toContain(`href="${sceneOne.split("/").pop()}"`);

    const zip = await JSZip.loadAsync(fs.readFileSync(outputPath));
    const nav = await zip.file(Object.keys(zip.files).find((name) => name.endsWith("nav.xhtml") || name.endsWith("toc.xhtml"))!)!.async("string");
    expect(nav).toMatch(/Chapter One<\/a>\s*<ol>\s*<li[^>]*>\s*<a[^>]*>Scene One/);
  });

  it("splits EPUB output above the flow size, and not with 0", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lyceum-flow-"));
    tempRoots.push(root);
    const source = path.join(root, "long.txt");
    fs.writeFileSync(source, Array.from({ length: 400 }, () => PARAGRAPH).join("\n\n"));
    const count = async (flow: number) => {
      const outputPath = path.join(root, `out-${flow}.epub`);
      await convertViaLyceum({
        sourcePath: source, sourceFormat: "txt", targetFormat: "epub",
        packageRoot: path.join(root, `p-${flow}.lyceum`), outputPath, conversionOptions: { epubFlowSize: flow },
      });
      const zip = await JSZip.loadAsync(fs.readFileSync(outputPath));
      return Object.keys(zip.files).filter((name) => /\.xhtml$/.test(name) && !/nav|toc|cover/.test(name)).length;
    };
    expect(await count(0)).toBe(1);
    expect(await count(100)).toBeGreaterThanOrEqual(3);
  }, 30000);
});
