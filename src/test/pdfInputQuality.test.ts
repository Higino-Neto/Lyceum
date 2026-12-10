import JSZip from "jszip";
import { PDFDocument, PDFName, PDFNumber, PDFString, StandardFonts, type PDFFont, type PDFPage, type PDFRef } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { fontStyleFromName } from "../lib/pdf-to-epub/fontAnalysis";
import { createLine } from "../lib/pdf-to-epub/geometry";
import { buildSectionsFromOutline } from "../lib/pdf-to-epub/outline";
import { convertPdfToEpub } from "../lib/pdf-to-epub/pipeline";
import { joinParagraphLines } from "../lib/pdf-to-epub/text";
import type { Block, Line } from "../lib/pdf-to-epub/types";

const WIDTH = 420;
const HEIGHT = 595;
const LEFT = 50;
const MEASURE = 320;
const SIZE = 11;
const LEADING = 14;

const FILLER =
  "The traveller walked along the quiet road past the old mill and the river where the morning light fell on the water and the fields beyond were green and still";

interface Writer {
  pdf: PDFDocument;
  regular: PDFFont;
  italic: PDFFont;
  bold: PDFFont;
  page: PDFPage;
  y: number;
  pages: PDFPage[];
}

function newPage(writer: Writer) {
  const page = writer.pdf.addPage([WIDTH, HEIGHT]);
  const number = writer.pages.length + 1;
  // Running header (book title) and a centred page number.
  page.drawText("A Short Book", { x: LEFT, y: HEIGHT - 30, size: 9, font: writer.regular });
  page.drawText(String(number), { x: WIDTH / 2 - 3, y: 25, size: 9, font: writer.regular });
  writer.pages.push(page);
  writer.page = page;
  writer.y = HEIGHT - 70;
}

/** Words of a line as [text, font] runs, drawn left to right. */
function drawLine(writer: Writer, runs: Array<[string, PDFFont]>, indent = 0) {
  if (writer.y < 60) newPage(writer);
  let x = LEFT + indent;
  for (const [text, font] of runs) {
    writer.page.drawText(text, { x, y: writer.y, size: SIZE, font });
    x += font.widthOfTextAtSize(text, SIZE) + font.widthOfTextAtSize(" ", SIZE);
  }
  writer.y -= LEADING;
}

/** Wraps plain words to full-measure lines (the last one short). */
function drawParagraph(writer: Writer, text: string) {
  const words = text.split(" ");
  let current: string[] = [];
  let first = true;
  const width = (list: string[]) => writer.regular.widthOfTextAtSize(list.join(" "), SIZE);
  for (const word of words) {
    const limit = MEASURE - (first ? 15 : 0);
    if (current.length && width([...current, word]) > limit) {
      drawLine(writer, [[current.join(" "), writer.regular]], first ? 15 : 0);
      first = false;
      current = [];
    }
    current.push(word);
  }
  if (current.length) drawLine(writer, [[current.join(" "), writer.regular]], first ? 15 : 0);
}

function drawHeading(writer: Writer, text: string) {
  if (writer.y < 200) newPage(writer);
  writer.y -= 20;
  writer.page.drawText(text, { x: LEFT, y: writer.y, size: 18, font: writer.bold });
  writer.y -= 34;
}

function addOutline(pdf: PDFDocument, entries: Array<{ title: string; page: PDFPage; top: number; children?: Array<{ title: string; page: PDFPage; top: number }> }>) {
  const context = pdf.context;
  const outlinesRef = context.nextRef();
  const build = (list: NonNullable<(typeof entries)[number]["children"]>, parent: PDFRef) => {
    const refs = list.map(() => context.nextRef());
    list.forEach((entry, index) => {
      const dict = context.obj({
        Title: PDFString.of(entry.title),
        Parent: parent,
        Dest: [entry.page.ref, PDFName.of("XYZ"), PDFNumber.of(0), PDFNumber.of(entry.top), PDFNumber.of(0)],
      });
      if (index > 0) dict.set(PDFName.of("Prev"), refs[index - 1]!);
      if (index < list.length - 1) dict.set(PDFName.of("Next"), refs[index + 1]!);
      const children = (entry as (typeof entries)[number]).children;
      if (children?.length) {
        const childRefs = build(children, refs[index]!);
        dict.set(PDFName.of("First"), childRefs[0]!);
        dict.set(PDFName.of("Last"), childRefs[childRefs.length - 1]!);
        dict.set(PDFName.of("Count"), PDFNumber.of(children.length));
      }
      context.assign(refs[index]!, dict);
    });
    return refs;
  };
  const top = build(entries, outlinesRef);
  context.assign(outlinesRef, context.obj({ Type: "Outlines", First: top[0]!, Last: top[top.length - 1]!, Count: top.length }));
  pdf.catalog.set(PDFName.of("Outlines"), outlinesRef);
}

async function buildBook() {
  const pdf = await PDFDocument.create();
  const writer: Writer = {
    pdf,
    regular: await pdf.embedFont(StandardFonts.TimesRoman),
    italic: await pdf.embedFont(StandardFonts.TimesRomanItalic),
    bold: await pdf.embedFont(StandardFonts.TimesRomanBold),
    page: undefined as unknown as PDFPage,
    y: 0,
    pages: [],
  };
  newPage(writer);
  const marks: Array<{ title: string; page: PDFPage; top: number }> = [];
  for (const [index, title] of ["One", "Two"].entries()) {
    drawHeading(writer, `Chapter ${title}`);
    marks.push({ title: `Chapter ${title}`, page: writer.page, top: writer.y + 34 + SIZE });
    drawParagraph(writer, `${FILLER} and the conversation turned to the well-known story.`);
    if (index === 0) {
      // A paragraph that runs off the page: it must stay one paragraph.
      while (writer.y > 60 + LEADING * 3) drawParagraph(writer, `${FILLER}.`);
      writer.y = 60 + LEADING;
      drawParagraph(writer, `${FILLER} while the long sentence went on across the page break and ended only on the following page with the word finale.`);
    }
    // Hyphenated line ends: a typesetting break and a real compound.
    drawLine(writer, [["They sat down for a long and friendly conver-", writer.regular]], 15);
    drawLine(writer, [["sation about the well-", writer.regular]]);
    drawLine(writer, [["known road and its history.", writer.regular]]);
    // An italic phrase inside a paragraph.
    drawLine(writer, [["She called it", writer.regular], ["The Silent River", writer.italic], ["and smiled.", writer.regular]], 15);
    for (let count = 0; count < 3; count += 1) drawParagraph(writer, `${FILLER}.`);
  }
  addOutline(pdf, [
    { title: "Part I", page: marks[0]!.page, top: marks[0]!.top + 2, children: marks },
  ]);
  return new Uint8Array(await pdf.save()).buffer;
}

async function convertedText(buffer: ArrayBuffer) {
  const result = await convertPdfToEpub(buffer, { language: "en" });
  const zip = await JSZip.loadAsync(result.epub);
  const names = Object.keys(zip.files).filter((name) => /text\/chapter-.*\.xhtml$/.test(name)).sort();
  const chapters = await Promise.all(names.map((name) => zip.file(name)!.async("string")));
  const nav = await zip.file("OEBPS/toc.xhtml")!.async("string");
  return { chapters, nav, html: chapters.join("\n") };
}

describe("PDF input quality", () => {
  it("reads PostScript and TeX font names for bold and italic", () => {
    expect(fontStyleFromName("ABCDEF+Times-BoldItalic")).toEqual({ bold: true, italic: true });
    expect(fontStyleFromName("TimesNewRomanPS-ItalicMT")).toEqual({ bold: false, italic: true });
    expect(fontStyleFromName("Minion-It")).toEqual({ bold: false, italic: true });
    expect(fontStyleFromName("Garamond,Bold")).toEqual({ bold: true, italic: false });
    expect(fontStyleFromName("XYZ+CMTI10")).toEqual({ bold: false, italic: true });
    expect(fontStyleFromName("XYZ+CMBX12")).toEqual({ bold: true, italic: false });
    expect(fontStyleFromName("XYZ+LMRoman10-Regular")).toEqual({ bold: false, italic: false });
    expect(fontStyleFromName("Italianno-Regular")).toEqual({ bold: false, italic: false });
    expect(fontStyleFromName("XORMUP+NimbusRomNo9L-Medi")).toEqual({ bold: true, italic: false });
    expect(fontStyleFromName("NimbusRomNo9L-ReguItal")).toEqual({ bold: false, italic: true });
    expect(fontStyleFromName("Roboto-Medium")).toEqual({ bold: false, italic: false });
  });

  it("removes a line-end hyphen only when the document spells the word joined", () => {
    const lineAt = (text: string, y: number, width: number): Line =>
      createLine([{ text, x: 50, y, width, height: 10, fontName: "Times-Roman", fontSize: 10, pageNumber: 1 }]);
    const vocabulary = new Map([["conversation", 2], ["well-known", 1]]);
    const broken = [lineAt("a long conver-", 100, 320), lineAt("sation went on", 114, 200)];
    const compound = [lineAt("the story was well-", 100, 320), lineAt("known to all", 114, 200)];
    expect(joinParagraphLines(broken, 370, 320, vocabulary)).toBe("a long conversation went on");
    expect(joinParagraphLines(compound, 370, 320, vocabulary)).toBe("the story was well-known to all");
  });

  it("starts sections at outline destinations, nested by bookmark depth", () => {
    const block = (type: Block["type"], text: string, page: number, y: number): Block => ({
      type,
      text,
      children: [],
      pageRange: { start: page, end: page },
      bbox: { x0: 50, y0: y, x1: 300, y1: y + 12, width: 250, height: 12 },
    });
    const blocks = [
      block("paragraph", "Title page", 1, 100),
      block("chapter", "Chapter One", 2, 80),
      block("paragraph", "Body one", 2, 120),
      block("paragraph", "Body one, second page", 3, 80),
      block("paragraph", "Section heading in body text", 3, 300),
      block("paragraph", "Body two", 3, 320),
    ];
    const sections = buildSectionsFromOutline(blocks, [
      { title: "Part I", level: 1, page: 2 },
      { title: "Chapter One", level: 2, page: 2 },
      { title: "A Section", level: 2, page: 3, top: 295 },
    ]);
    expect(sections?.map((section) => [section.title, section.level, section.children.length, section.front ?? false])).toEqual([
      [undefined, 1, 1, true],
      ["Chapter One", 2, 3, false],
      ["A Section", 2, 2, false],
    ]);
    expect(sections?.[1]?.leadingTocEntries).toEqual([{ title: "Part I", level: 1 }]);
  });

  it("converts a typeset PDF: outline TOC, joined paragraphs, no running heads, italics", async () => {
    const { chapters, nav, html } = await convertedText(await buildBook());
    const text = html.replace(/<[^>]+>/g, "");

    // Outline: one file per chapter, nested under the part.
    expect(nav).toMatch(/Part I<\/a>\s*<ol>\s*<li><a[^>]*>Chapter One<\/a>/);
    expect(nav).toContain("Chapter Two</a>");
    expect(chapters).toHaveLength(2);

    // Running header and page numbers are gone; body text is all there.
    expect(text).not.toContain("A Short Book");
    expect(text).not.toMatch(/>\s*\d+\s*</);
    expect(html.match(/<p[^>]*>[^<]*\b\d{1,2}\s*<\/p>/g) ?? []).toEqual([]);

    // The paragraph across the page break is one paragraph.
    const crossing = html.match(/<p[^>]*>(?:(?!<\/p>).)*page break(?:(?!<\/p>).)*<\/p>/s)?.[0] ?? "";
    expect(crossing.replace(/<[^>]+>/g, "")).toMatch(/across the page break and ended only on the following page with the word finale\.$/);

    // De-hyphenation keeps compounds and joins broken words.
    expect(text).toContain("friendly conversation about the well-known road");
    expect(text).not.toContain("conver-");

    // Italic run from the font.
    expect(html).toContain("<em>The Silent River</em>");
  }, 30000);
});
