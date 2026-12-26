/**
 * The cover given to books that have none (TXT, HTML, DOCX, coverless EPUBs):
 * the same one the library shows for them.
 */
import { createRequire } from "node:module";
import type sharpType from "sharp";
import { renderBookCover } from "../../../core/library/bookCover/bookCover";
import type { LyceumPackage } from "../schema/types";

const require = createRequire(import.meta.url);

export const COVER_WIDTH = 1600;
export const COVER_HEIGHT = 2560;

export const renderCoverSvg = (title: string, author?: string) =>
  renderBookCover(title, author, { width: COVER_WIDTH, height: COVER_HEIGHT }, 240);

export async function renderDefaultCover(title: string, author?: string): Promise<Uint8Array> {
  const sharp = require("sharp") as typeof sharpType;
  const jpeg = await sharp(Buffer.from(renderCoverSvg(title, author)), { density: 72 })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 88, mozjpeg: true })
    .toBuffer();
  return new Uint8Array(jpeg);
}

export function packageHasCover(pkg: LyceumPackage) {
  return Boolean(pkg.textual?.resources?.some((resource) => resource.properties?.split(/\s+/).includes("cover-image")));
}

/** Adds a generated cover to a textual package that has none. */
export async function withDefaultCover(pkg: LyceumPackage): Promise<LyceumPackage> {
  if (!pkg.textual || packageHasCover(pkg)) return pkg;
  const data = await renderDefaultCover(pkg.metadata.title || "Untitled", pkg.metadata.author);
  const usedIds = new Set((pkg.textual.resources || []).map((resource) => resource.id));
  let id = "lyceum-cover";
  for (let suffix = 2; usedIds.has(id); suffix += 1) id = `lyceum-cover-${suffix}`;
  return {
    ...pkg,
    textual: {
      ...pkg.textual,
      resources: [
        ...(pkg.textual.resources || []),
        { id, href: `images/${id}.jpg`, mediaType: "image/jpeg", properties: "cover-image", data },
      ],
    },
  };
}
