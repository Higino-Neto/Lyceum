/** Finishing touches for a Word document printed to PDF (pure: no Electron). */
import type { DocxPrintPreparation } from "../../src/lib/lyceum/importers/docxImporter";

/** Pages (0-based) that use a header/footer other than the default one. */
export function variantPages(pageCount: number, preparation: Pick<DocxPrintPreparation, "templates">) {
  const first = preparation.templates.first ? [0] : [];
  const even: number[] = [];
  if (preparation.templates.even) {
    for (let index = 1; index < pageCount; index += 2) even.push(index);
  }
  return { first, even };
}

/**
 * Sets the PDF metadata and composes headers and footers. Chromium prints one
 * header/footer template per job, so when Word uses a different first-page
 * or even-page header the body is printed bare and every page gets its bands
 * (top and bottom margin) stamped from the print with the right template.
 * Pages are never replaced, so the outline, links and tags Chromium wrote
 * keep pointing at the right pages, and each header appears exactly once.
 */
export async function finishPdf(
  base: Uint8Array,
  /** Prints with each header/footer variant; an empty array means "blank". */
  variants: { default?: Uint8Array; first?: Uint8Array; even?: Uint8Array },
  preparation: Pick<DocxPrintPreparation, "templates" | "title" | "author" | "subject" | "keywords" | "language" | "headerBandPt" | "footerBandPt">,
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  const { PDFDocument } = await import("pdf-lib");
  const document = await PDFDocument.load(base, { updateMetadata: false });
  const pages = document.getPages();
  const { first, even } = variantPages(pages.length, preparation);
  const firstSet = new Set(variants.first ? first : []);
  const evenSet = new Set(variants.even ? even : []);

  const loaded = new Map<Uint8Array, Awaited<ReturnType<typeof PDFDocument.load>>>();
  const load = async (bytes: Uint8Array) => {
    if (!loaded.has(bytes)) loaded.set(bytes, await PDFDocument.load(bytes, { updateMetadata: false }));
    return loaded.get(bytes)!;
  };
  if (variants.default || variants.first || variants.even) {
    for (let index = 0; index < pages.length; index += 1) {
      const source = firstSet.has(index) ? variants.first : evenSet.has(index) ? variants.even : variants.default;
      // An empty print stands for a page whose header and footer are blank.
      if (!source || source.length === 0) continue;
      const from = (await load(source)).getPages()[index];
      const target = pages[index]!;
      if (!from) continue;
      const { width, height } = target.getSize();
      const header = Math.min(height / 2, Math.max(0, preparation.headerBandPt));
      const footer = Math.min(height / 2, Math.max(0, preparation.footerBandPt));
      for (const band of [{ y: height - header, h: header }, { y: 0, h: footer }]) {
        if (band.h <= 0.5) continue;
        const embedded = await document.embedPage(from, { left: 0, bottom: band.y, right: width, top: band.y + band.h });
        target.drawPage(embedded, { x: 0, y: band.y, width, height: band.h });
      }
    }
  }

  if (preparation.title) document.setTitle(preparation.title, { showInWindowTitleBar: true });
  if (preparation.author) document.setAuthor(preparation.author);
  if (preparation.subject) document.setSubject(preparation.subject);
  if (preparation.keywords?.length) document.setKeywords(preparation.keywords);
  if (preparation.language) document.setLanguage(preparation.language);
  document.setCreator("Lyceum");
  document.setProducer("Lyceum");
  const bytes = await document.save({ useObjectStreams: true });
  return { bytes, pageCount: pages.length };
}
