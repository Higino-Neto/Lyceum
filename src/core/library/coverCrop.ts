/** The part of an image used as a cover, in fractions of its width and height. */
export interface CoverCrop {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Of a PDF: in the place of its first page, before it, a cut of the page it
 * already has, or only in the library. The other books carry it inside.
 */
export type CoverMode = "replace" | "prepend" | "crop" | "library";

/** Width over height of a cover when the book has no page to take it from. */
export const COVER_FRAME = 2 / 3;

const between = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * The part of the image that fills the frame, so no blank band is ever left:
 * the largest one for a zoom of 1, around a center given in fractions.
 */
export function cropFor(imageRatio: number, frameRatio: number, zoom = 1, center = { x: 0.5, y: 0.5 }): CoverCrop {
  const wide = imageRatio > frameRatio;
  const scale = 1 / Math.max(1, zoom);
  const width = (wide ? frameRatio / imageRatio : 1) * scale;
  const height = (wide ? 1 : imageRatio / frameRatio) * scale;
  return {
    x: between(center.x - width / 2, 0, 1 - width),
    y: between(center.y - height / 2, 0, 1 - height),
    width,
    height,
  };
}

export function isCoverCrop(value: unknown): value is CoverCrop {
  if (!value || typeof value !== "object") return false;
  const { x, y, width, height } = value as Record<string, unknown>;
  return [x, y, width, height].every((part) => typeof part === "number" && part >= 0 && part <= 1.0001) && Number(width) > 0 && Number(height) > 0;
}

/** The crop in whole pixels of an image, inside it. */
export function cropPixels(crop: CoverCrop, imageWidth: number, imageHeight: number) {
  const left = between(Math.round(crop.x * imageWidth), 0, imageWidth - 1);
  const top = between(Math.round(crop.y * imageHeight), 0, imageHeight - 1);
  return {
    left,
    top,
    width: between(Math.round(crop.width * imageWidth), 1, imageWidth - left),
    height: between(Math.round(crop.height * imageHeight), 1, imageHeight - top),
  };
}

interface PageBox { x: number; y: number; width: number; height: number }

/**
 * The part of a PDF page, in its own units, that a crop of the page as it is
 * seen takes. PDF counts from the bottom, and `rotation` turns the page
 * clockwise only when it is shown.
 */
export function cropPageBox(box: PageBox, rotation: number, crop: CoverCrop): PageBox {
  const after = { x: 1 - crop.x - crop.width, y: 1 - crop.y - crop.height };
  const turn = ((rotation % 360) + 360) % 360;
  const part = turn === 90 ? { x: crop.y, y: crop.x, width: crop.height, height: crop.width }
    : turn === 180 ? { x: after.x, y: crop.y, width: crop.width, height: crop.height }
      : turn === 270 ? { x: after.y, y: after.x, width: crop.height, height: crop.width }
        : { x: crop.x, y: after.y, width: crop.width, height: crop.height };
  return { x: box.x + part.x * box.width, y: box.y + part.y * box.height, width: part.width * box.width, height: part.height * box.height };
}
