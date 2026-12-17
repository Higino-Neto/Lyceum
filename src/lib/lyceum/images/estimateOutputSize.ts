import fs from "node:fs";
import path from "node:path";
import JSZip, { type JSZipObject } from "jszip";
import type { LyceumConversionOptions } from "../schema/types";
import { optimizeImageBytes, resolveImageSettings } from "./imageOptimizer";

const MEDIA_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
};
const SAMPLE_COUNT = 6;

/** Formats whose size after conversion is mostly their images. */
export const SIZE_ESTIMATE_FORMATS = new Set(["cbz", "epub"]);

/**
 * Approximate size of a book after its images go through the optimizer:
 * a few images spread over the file are really converted and their ratio is
 * applied to the rest. Null when the format cannot be estimated this way.
 */
export async function estimateConvertedSize(
  sourcePath: string,
  sourceFormat: string,
  options?: LyceumConversionOptions | null,
): Promise<number | null> {
  if (!SIZE_ESTIMATE_FORMATS.has(sourceFormat)) return null;
  const zip = await JSZip.loadAsync(await fs.promises.readFile(sourcePath));
  const images: Array<{ entry: JSZipObject; mediaType: string; size: number }> = [];
  let otherBytes = 0;
  for (const entry of Object.values(zip.files)) {
    if (entry.dir || entry.name.startsWith("__MACOSX")) continue;
    const data = (entry as JSZipObject & { _data?: { compressedSize?: number; uncompressedSize?: number } })._data;
    const mediaType = MEDIA_TYPES[path.posix.extname(entry.name).toLowerCase()];
    if (mediaType) images.push({ entry, mediaType, size: data?.uncompressedSize ?? 0 });
    else otherBytes += data?.compressedSize ?? 0;
  }
  const imageBytes = images.reduce((sum, image) => sum + image.size, 0);
  const settings = resolveImageSettings(options);
  if (!settings || images.length === 0) return imageBytes + otherBytes;

  const step = Math.max(1, images.length / SAMPLE_COUNT);
  const sample = Array.from({ length: Math.min(SAMPLE_COUNT, images.length) }, (_, index) => images[Math.floor(index * step)]!);
  let before = 0;
  let after = 0;
  for (const { entry, mediaType } of sample) {
    const bytes = await entry.async("uint8array");
    try {
      after += (await optimizeImageBytes(bytes, mediaType, settings)).data.byteLength;
      before += bytes.byteLength;
    } catch {
      // Unreadable image: the conversion itself reports it.
    }
  }
  return Math.round(before > 0 ? imageBytes * (after / before) + otherBytes : imageBytes + otherBytes);
}
