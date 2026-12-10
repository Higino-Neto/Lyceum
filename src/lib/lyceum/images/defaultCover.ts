/**
 * A typographic cover for books that have none (TXT, HTML, DOCX, coverless
 * EPUBs). Deterministic: the same title and author always give the same
 * image, with the palette picked from a hash of the title.
 */
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import type sharpType from "sharp";
import type { LyceumPackage } from "../schema/types";
import { escapeXml } from "../textual";

const require = createRequire(import.meta.url);

/** Background, ink and accent: muted, high-contrast pairs. */
const PALETTES: Array<{ background: string; ink: string; accent: string }> = [
  { background: "#1f2a44", ink: "#f4efe6", accent: "#c9a96e" },
  { background: "#2e4a3f", ink: "#f2efe4", accent: "#d8b26e" },
  { background: "#5b2333", ink: "#f7efe9", accent: "#e0b98a" },
  { background: "#f1ebdd", ink: "#24292e", accent: "#9c3d2e" },
  { background: "#e8e4d8", ink: "#1d3557", accent: "#b5838d" },
  { background: "#2b2d42", ink: "#edf2f4", accent: "#ef8354" },
  { background: "#3d405b", ink: "#f4f1de", accent: "#e07a5f" },
  { background: "#f6f1e7", ink: "#3a2e39", accent: "#4f6d7a" },
];

export const COVER_WIDTH = 1600;
export const COVER_HEIGHT = 2560;

/** Greedy line breaking by an estimated advance of `charWidth` per character. */
function wrapText(text: string, maxChars: number, maxLines: number) {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    if (line && (line.length + 1 + word.length) > maxChars) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = `${kept[maxLines - 1]!.replace(/[\s,;:.-]+$/, "")}…`;
    return kept;
  }
  return lines;
}

/** Largest font size (from a list) at which the title fits in its box. */
function fitTitle(title: string) {
  for (const size of [190, 170, 150, 132, 116, 100, 88, 76]) {
    const maxChars = Math.floor((COVER_WIDTH - 360) / (size * 0.6));
    const lines = wrapText(title, maxChars, 6);
    if (lines.length * size * 1.18 <= 1150 && !lines.some((line) => line.length > maxChars + 2)) return { size, lines };
  }
  return { size: 76, lines: wrapText(title, Math.floor((COVER_WIDTH - 360) / (76 * 0.6)), 8) };
}

export function renderCoverSvg(title: string, author?: string) {
  const digest = createHash("sha1").update(`${title}\u0000${author ?? ""}`).digest();
  const palette = PALETTES[digest[0]! % PALETTES.length]!;
  const { size, lines } = fitTitle(title.trim() || "Untitled");
  const titleBlock = lines.length * size * 1.18;
  const titleTop = 900 - titleBlock / 2 + size;
  const titleText = lines
    .map((line, index) => `<text x="800" y="${Math.round(titleTop + index * size * 1.18)}" font-size="${size}">${escapeXml(line)}</text>`)
    .join("");
  const ruleY = Math.round(titleTop + (lines.length - 1) * size * 1.18 + size * 0.75);
  const authorLines = author ? wrapText(author, 30, 2) : [];
  const authorText = authorLines
    .map((line, index) => `<text x="800" y="${2050 + index * 100}" font-size="80" letter-spacing="6">${escapeXml(line.toUpperCase())}</text>`)
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${COVER_WIDTH}" height="${COVER_HEIGHT}" viewBox="0 0 ${COVER_WIDTH} ${COVER_HEIGHT}">
<rect width="100%" height="100%" fill="${palette.background}"/>
<rect x="90" y="90" width="${COVER_WIDTH - 180}" height="${COVER_HEIGHT - 180}" fill="none" stroke="${palette.accent}" stroke-width="6"/>
<rect x="120" y="120" width="${COVER_WIDTH - 240}" height="${COVER_HEIGHT - 240}" fill="none" stroke="${palette.accent}" stroke-width="2"/>
<g fill="${palette.ink}" font-family="Noto Serif, DejaVu Serif, Liberation Serif, Georgia, serif" text-anchor="middle" font-weight="600">${titleText}</g>
<line x1="620" y1="${ruleY}" x2="980" y2="${ruleY}" stroke="${palette.accent}" stroke-width="6"/>
<circle cx="800" cy="${ruleY}" r="14" fill="${palette.accent}"/>
<g fill="${palette.ink}" font-family="Noto Sans, DejaVu Sans, Liberation Sans, Helvetica, Arial, sans-serif" text-anchor="middle">${authorText}</g>
</svg>`;
}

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
