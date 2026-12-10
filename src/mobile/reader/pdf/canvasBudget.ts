/**
 * Largest canvas (in device pixels) pdf.js may allocate per page. Phones with
 * little memory get a small budget; above it pdf.js scales the canvas with
 * CSS, which costs a bit of sharpness at extreme zoom but never memory spikes.
 */
export function maxCanvasPixelsFor(deviceMemoryGb: number | undefined, screenPixels: number) {
  const memory = deviceMemoryGb && deviceMemoryGb > 0 ? deviceMemoryGb : 2;
  const base = memory <= 2 ? 4_194_304 : memory <= 4 ? 6_291_456 : 12_582_912;
  // Always allow at least two screens worth so a page at fit-width is sharp.
  return Math.max(base, Math.min(16_777_216, Math.round(screenPixels * 2)));
}

export function deviceCanvasBudget() {
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  const ratio = window.devicePixelRatio || 1;
  return maxCanvasPixelsFor(memory, window.innerWidth * ratio * window.innerHeight * ratio);
}

/** Pixel ratio for rendering: full on capable phones, capped on small-memory ones. */
export function renderPixelRatio(deviceMemoryGb: number | undefined, devicePixelRatio: number) {
  if (deviceMemoryGb !== undefined && deviceMemoryGb <= 2) return Math.min(devicePixelRatio, 2);
  return devicePixelRatio;
}
