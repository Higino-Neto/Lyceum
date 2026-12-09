import path from "node:path";
import { createRequire } from "node:module";
import AdmZip from "adm-zip";

const require = createRequire(import.meta.url);

/**
 * Word's own preview (docProps/thumbnail, saved with "Save thumbnail"), or a
 * large picture that opens the document (a real cover). A picture found
 * after the text starts is usually a logo or a figure, so the book keeps the
 * typographic cover instead.
 */
export async function findDocxCoverImage(filePath: string): Promise<Buffer | null> {
  const zip = new AdmZip(filePath);
  const entries = zip.getEntries();
  const entry = (name: string) => entries.find((candidate) => candidate.entryName === name)
    ?? entries.find((candidate) => candidate.entryName.toLowerCase() === name.toLowerCase()) ?? null;
  for (const name of ["docProps/thumbnail.jpeg", "docProps/thumbnail.jpg", "docProps/thumbnail.png"]) {
    const found = entry(name);
    if (found) return found.getData();
  }
  const documentEntry = entry("word/document.xml");
  if (!documentEntry) return null;
  // The first ~200 KB are plenty to reach the first picture of a cover page.
  const xml = documentEntry.getData().subarray(0, 200_000).toString("utf8");
  const picture = /<a:blip\b[^>]*\br:embed="([^"]+)"|<v:imagedata\b[^>]*\br:id="([^"]+)"/.exec(xml);
  if (!picture) return null;
  const textBefore = Array.from(xml.slice(0, picture.index).matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g), (match) => match[1]).join("");
  if (textBefore.replace(/\s+/g, "").length > 120) return null;
  const relId = picture[1] ?? picture[2];
  const rels = entry("word/_rels/document.xml.rels")?.getData().toString("utf8") ?? "";
  const relationship = new RegExp(`<Relationship\\b[^>]*\\bId="${relId.replace(/[^\w-]/g, "")}"[^>]*>`).exec(rels)?.[0];
  const target = relationship?.match(/Target="([^"]+)"/)?.[1];
  if (!relationship || !target || /TargetMode="External"/.test(relationship)) return null;
  const mediaPath = target.startsWith("/") ? target.slice(1) : path.posix.normalize(path.posix.join("word", target));
  const media = entry(mediaPath);
  if (!media || !/\.(png|jpe?g|gif|webp|bmp)$/i.test(media.entryName)) return null;
  const data = media.getData();
  try {
    const sharp = require("sharp");
    const { width = 0, height = 0 } = await sharp(data).metadata();
    // A cover is big and taller than wide (or close to it).
    if (width < 300 || height < 300 || height < width * 0.9) return null;
  } catch {
    return null;
  }
  return data;
}
