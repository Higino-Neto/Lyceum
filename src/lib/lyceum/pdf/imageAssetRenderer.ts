/**
 * Crops figures out of PDF pages for PDF -> reflowable conversions: each page
 * is rendered once at high resolution and the image candidates found by the
 * PDF importer are cut from it. Node only (pdf.js + @napi-rs/canvas + sharp).
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import type { ImageCandidate } from "../../pdf-to-epub/types";

const require = createRequire(import.meta.url);

export function createPdfImageAssetRenderer(pdfPath: string, tempDir: string) {
  const renderedPages = new Map<number, Promise<{ path: string; width: number; height: number } | null>>();
  const renderPage = (pageNumber: number) => {
    if (!renderedPages.has(pageNumber)) {
      renderedPages.set(pageNumber, (async () => {
        const { renderPdfPageToPng } = await import("./pageRenderer");
        await fs.promises.mkdir(tempDir, { recursive: true });
        const renderedPath = path.join(tempDir, `page-hq-${pageNumber}.png`);
        const rendered = await renderPdfPageToPng(pdfPath, pageNumber, {
          scale: 2,
          maxDimension: 3200,
        });
        await fs.promises.writeFile(renderedPath, rendered.data);
        return { path: renderedPath, width: rendered.width, height: rendered.height };
      })());
    }
    return renderedPages.get(pageNumber)!;
  };

  return async (candidate: ImageCandidate) => {
    const rendered = await renderPage(candidate.pageNumber);
    if (!rendered) return null;
    const sharp = require("sharp");
    const scaleX = rendered.width / Math.max(1, candidate.pageWidth);
    const scaleY = rendered.height / Math.max(1, candidate.pageHeight);
    const padding = Math.max(4, Math.round(Math.min(rendered.width, rendered.height) * 0.006));
    const left = Math.max(0, Math.floor(candidate.bbox.x0 * scaleX) - padding);
    const top = Math.max(0, Math.floor(candidate.bbox.y0 * scaleY) - padding);
    const right = Math.min(rendered.width, Math.ceil(candidate.bbox.x1 * scaleX) + padding);
    const bottom = Math.min(rendered.height, Math.ceil(candidate.bbox.y1 * scaleY) + padding);
    const width = right - left;
    const height = bottom - top;
    if (width < 24 || height < 24) return null;
    const fullPage = left === 0 && top === 0 && right === rendered.width && bottom === rendered.height;
    const extension = fullPage ? "png" : "jpg";
    const outputName = `asset-p${candidate.pageNumber}-${left}-${top}-${width}-${height}.${extension}`;
    const outputPath = path.join(tempDir, outputName);
    const extracted = sharp(rendered.path).extract({ left, top, width, height });
    if (fullPage) await extracted.png({ compressionLevel: 9 }).toFile(outputPath);
    else await extracted.jpeg({ quality: 90, mozjpeg: true }).toFile(outputPath);
    return {
      href: `images/${candidate.id || path.parse(outputName).name}.${extension}`,
      mediaType: fullPage ? "image/png" : "image/jpeg",
      data: Uint8Array.from(await fs.promises.readFile(outputPath)),
      width,
      height,
    };
  };
}
