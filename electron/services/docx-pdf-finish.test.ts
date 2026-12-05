// @vitest-environment node
import { describe, expect, it } from "vitest";
import { PDFDict, PDFDocument, PDFName, StandardFonts } from "pdf-lib";
import { finishPdf, variantPages } from "./docx-pdf-finish";

const templates = (first?: boolean, even?: boolean) => ({
  default: { header: "<p>default</p>" },
  first: first ? { header: "<p>first</p>" } : undefined,
  even: even ? { header: "<p>even</p>" } : undefined,
});

async function pdf(pages: number, label?: string) {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  for (let index = 0; index < pages; index += 1) {
    const page = document.addPage([595, 842]);
    if (label) page.drawText(`${label} ${index + 1}`, { x: 40, y: 810, size: 10, font });
  }
  return document.save();
}

describe("variantPages", () => {
  it("picks the first page and the even pages (2, 4, …)", () => {
    expect(variantPages(5, { templates: templates(true, true) })).toEqual({ first: [0], even: [1, 3] });
    expect(variantPages(5, { templates: templates(false, false) })).toEqual({ first: [], even: [] });
  });
});

describe("finishPdf", () => {
  it("stamps each page's header band from its variant and writes the metadata", async () => {
    const result = await finishPdf(await pdf(4), {
      default: await pdf(4, "default"),
      first: await pdf(4, "first"),
      even: new Uint8Array(0),
    }, {
      templates: templates(true, true),
      title: "Relatório",
      author: "Autora",
      language: "pt-BR",
      headerBandPt: 72,
      footerBandPt: 72,
    });
    expect(result.pageCount).toBe(4);
    const document = await PDFDocument.load(result.bytes);
    expect(document.getTitle()).toBe("Relatório");
    expect(document.getAuthor()).toBe("Autora");
    // Page 1 (first) and 3 (default) got two bands each; even pages stay blank.
    const counts = document.getPages().map((page) => {
      const xobjects = page.node.Resources()?.lookup(PDFName.of("XObject"));
      return xobjects instanceof PDFDict ? xobjects.keys().length : 0;
    });
    expect(counts).toEqual([2, 0, 2, 0]);
  });
});
