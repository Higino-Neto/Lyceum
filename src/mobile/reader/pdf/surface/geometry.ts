/**
 * Pure geometry of the PDF reading surface.
 *
 * Content space: every page laid out once at zoom 1 ("fit width" in the
 * continuous flow, "fit page" in the paged flow). Zooming never changes this
 * layout; the screen shows content through a camera:
 *
 *   screen = content * zoom + translate
 *
 * so a pinch or a pan is only a change of three numbers, which the surface
 * applies as one GPU transform.
 */

export type SurfaceMode = "continuous" | "paged";

export interface PageSlot {
  /** Page box in content space (zoom 1). */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SurfaceLayout {
  mode: SurfaceMode;
  slots: PageSlot[];
  width: number;
  height: number;
}

export interface Camera {
  zoom: number;
  tx: number;
  ty: number;
}

export interface Viewport {
  width: number;
  height: number;
}

export const PAGE_GAP = 8;
export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 8;

/**
 * Page sizes in PDF points, already rotated. A uniform margin crop keeps each
 * page's proportions, so it is applied inside the page box, not here.
 */
export function layoutPages(sizes: Array<{ width: number; height: number }>, viewport: Viewport, mode: SurfaceMode): SurfaceLayout {
  const slots: PageSlot[] = [];
  if (mode === "continuous") {
    let y = 0;
    const width = Math.max(1, viewport.width);
    for (const size of sizes) {
      const ratio = pageRatio(size);
      const height = Math.max(1, width * ratio);
      slots.push({ x: 0, y, width, height });
      y += height + PAGE_GAP;
    }
    return { mode, slots, width, height: Math.max(1, y - (sizes.length ? PAGE_GAP : 0)) };
  }
  // Paged: one page per screen-sized cell, side by side; each page fits the cell.
  const cellWidth = Math.max(1, viewport.width);
  const cellHeight = Math.max(1, viewport.height);
  sizes.forEach((size, index) => {
    const ratio = pageRatio(size);
    let width = cellWidth;
    let height = width * ratio;
    if (height > cellHeight) {
      height = cellHeight;
      width = height / ratio;
    }
    slots.push({ x: index * cellWidth + (cellWidth - width) / 2, y: (cellHeight - height) / 2, width, height });
  });
  return { mode, slots, width: cellWidth * Math.max(1, sizes.length), height: cellHeight };
}

function pageRatio(size: { width: number; height: number }) {
  return size.width > 0 && size.height > 0 ? size.height / size.width : 1.414;
}

/** Keeps the document on screen: centred when smaller than the viewport, edge to edge otherwise. */
export function clampCamera(camera: Camera, layout: SurfaceLayout, viewport: Viewport): Camera {
  const zoom = clamp(camera.zoom, MIN_ZOOM, MAX_ZOOM);
  const scaledWidth = layout.width * zoom;
  const scaledHeight = layout.height * zoom;
  const tx = scaledWidth <= viewport.width ? (viewport.width - scaledWidth) / 2 : clamp(camera.tx, viewport.width - scaledWidth, 0);
  const ty = scaledHeight <= viewport.height
    ? (layout.mode === "paged" ? (viewport.height - scaledHeight) / 2 : 0)
    : clamp(camera.ty, viewport.height - scaledHeight, 0);
  return { zoom, tx, ty };
}

/** Zoom to `zoom` keeping the content point under `focus` (screen coordinates) still. */
export function zoomAround(camera: Camera, zoom: number, focus: { x: number; y: number }): Camera {
  const next = clamp(zoom, MIN_ZOOM, MAX_ZOOM);
  const contentX = (focus.x - camera.tx) / camera.zoom;
  const contentY = (focus.y - camera.ty) / camera.zoom;
  return { zoom: next, tx: focus.x - contentX * next, ty: focus.y - contentY * next };
}

/**
 * One frame of a two-finger gesture: the content point that was under the
 * fingers' midpoint when the gesture began follows the midpoint, at the zoom
 * given by how far apart the fingers are now. Pinch and pan in one motion.
 */
export function pinchFrame(start: Camera, startMid: { x: number; y: number }, startDistance: number, mid: { x: number; y: number }, distance: number): Camera {
  const zoom = clamp(start.zoom * (distance / Math.max(1, startDistance)), MIN_ZOOM, MAX_ZOOM);
  const contentX = (startMid.x - start.tx) / start.zoom;
  const contentY = (startMid.y - start.ty) / start.zoom;
  return { zoom, tx: mid.x - contentX * zoom, ty: mid.y - contentY * zoom };
}

/** Index of the first slot whose bottom edge is below `contentY` (binary search; slots are sorted). */
export function slotAtOrAfter(layout: SurfaceLayout, contentY: number): number {
  const slots = layout.slots;
  let low = 0;
  let high = slots.length - 1;
  let found = slots.length;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (slots[mid].y + slots[mid].height >= contentY) {
      found = mid;
      high = mid - 1;
    } else low = mid + 1;
  }
  return found;
}

/** Pages (0-based) that intersect the viewport, grown by `margin` screen pixels on each side. */
export function visiblePages(layout: SurfaceLayout, camera: Camera, viewport: Viewport, margin = 0): number[] {
  const result: number[] = [];
  if (!layout.slots.length) return result;
  const left = (-margin - camera.tx) / camera.zoom;
  const right = (viewport.width + margin - camera.tx) / camera.zoom;
  const top = (-margin - camera.ty) / camera.zoom;
  const bottom = (viewport.height + margin - camera.ty) / camera.zoom;
  if (layout.mode === "continuous") {
    for (let index = slotAtOrAfter(layout, top); index < layout.slots.length; index += 1) {
      const slot = layout.slots[index];
      if (slot.y > bottom) break;
      if (slot.x + slot.width >= left && slot.x <= right) result.push(index);
    }
    return result;
  }
  const cell = layout.width / layout.slots.length;
  const first = Math.max(0, Math.floor(left / cell));
  const last = Math.min(layout.slots.length - 1, Math.floor(right / cell));
  for (let index = first; index <= last; index += 1) {
    const slot = layout.slots[index];
    if (slot.x + slot.width >= left && slot.x <= right && slot.y + slot.height >= top && slot.y <= bottom) result.push(index);
  }
  return result;
}

/** The page the reader is on: the one crossing a line a third of the way down the screen (centre column in the paged flow). */
export function currentPageIndex(layout: SurfaceLayout, camera: Camera, viewport: Viewport): number {
  if (!layout.slots.length) return 0;
  if (layout.mode === "paged") {
    const cell = layout.width / layout.slots.length;
    const centre = (viewport.width / 2 - camera.tx) / camera.zoom;
    return clamp(Math.floor(centre / cell), 0, layout.slots.length - 1);
  }
  const line = (viewport.height / 3 - camera.ty) / camera.zoom;
  return clamp(slotAtOrAfter(layout, line), 0, layout.slots.length - 1);
}

/** Where a page sits relative to the screen, to restore the same spot after the layout changes (rotation, crop, mode). */
export interface SurfaceAnchor {
  page: number;
  /** Fraction of the page height at the top of the screen (continuous) and of the width at the left edge. */
  fy: number;
  fx: number;
  zoom: number;
}

export function captureAnchor(layout: SurfaceLayout, camera: Camera, viewport: Viewport): SurfaceAnchor {
  const page = currentPageIndex(layout, camera, viewport);
  const slot = layout.slots[page];
  if (!slot) return { page: 0, fx: 0, fy: 0, zoom: camera.zoom };
  const contentX = -camera.tx / camera.zoom;
  const contentY = -camera.ty / camera.zoom;
  return {
    page,
    fx: (contentX - slot.x) / slot.width,
    fy: (contentY - slot.y) / slot.height,
    zoom: camera.zoom,
  };
}

export function restoreAnchor(layout: SurfaceLayout, anchor: SurfaceAnchor, viewport: Viewport): Camera {
  const slot = layout.slots[clamp(anchor.page, 0, layout.slots.length - 1)];
  if (!slot) return { zoom: 1, tx: 0, ty: 0 };
  const zoom = anchor.zoom;
  const contentX = slot.x + anchor.fx * slot.width;
  const contentY = slot.y + anchor.fy * slot.height;
  return clampCamera({ zoom, tx: -contentX * zoom, ty: -contentY * zoom }, layout, viewport);
}

/** Camera showing the top of a page (continuous) or the page's cell (paged), at the current zoom. */
export function cameraForPage(layout: SurfaceLayout, camera: Camera, viewport: Viewport, pageIndex: number, offsetFraction = 0): Camera {
  const slot = layout.slots[clamp(pageIndex, 0, layout.slots.length - 1)];
  if (!slot) return camera;
  if (layout.mode === "paged") {
    const cell = layout.width / layout.slots.length;
    return clampCamera({ zoom: camera.zoom, tx: -(pageIndex * cell) * camera.zoom, ty: camera.ty }, layout, viewport);
  }
  return clampCamera({ zoom: camera.zoom, tx: camera.tx, ty: -(slot.y + offsetFraction * slot.height) * camera.zoom }, layout, viewport);
}

export function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

/** Pixel width to render a page at, rounded to a step so nearby zooms share cached images. */
export function renderWidth(cssWidth: number, devicePixelRatio: number, maxWidth: number) {
  const wanted = Math.max(64, cssWidth * devicePixelRatio);
  const step = wanted < 600 ? 60 : 120;
  return Math.min(maxWidth, Math.ceil(wanted / step) * step);
}

/** A screen point as a page and a position inside it (fractions), independent of layout and zoom. */
export interface PagePoint { page: number; fx: number; fy: number }

export function pagePointAt(layout: SurfaceLayout, camera: Camera, point: { x: number; y: number }): PagePoint {
  const contentX = (point.x - camera.tx) / camera.zoom;
  const contentY = (point.y - camera.ty) / camera.zoom;
  let page = 0;
  if (layout.mode === "paged") {
    const cell = layout.width / Math.max(1, layout.slots.length);
    page = clamp(Math.floor(contentX / cell), 0, layout.slots.length - 1);
  } else {
    page = clamp(slotAtOrAfter(layout, contentY), 0, layout.slots.length - 1);
  }
  const slot = layout.slots[page];
  if (!slot) return { page: 0, fx: 0.5, fy: 0 };
  return { page, fx: (contentX - slot.x) / slot.width, fy: (contentY - slot.y) / slot.height };
}

/** Camera at `zoom` that puts a page point back under the screen point `at`. */
export function cameraWithPagePointAt(layout: SurfaceLayout, viewport: Viewport, target: PagePoint, at: { x: number; y: number }, zoom: number): Camera {
  const slot = layout.slots[clamp(target.page, 0, layout.slots.length - 1)];
  if (!slot) return clampCamera({ zoom, tx: 0, ty: 0 }, layout, viewport);
  const contentX = slot.x + target.fx * slot.width;
  const contentY = slot.y + target.fy * slot.height;
  return clampCamera({ zoom, tx: at.x - contentX * zoom, ty: at.y - contentY * zoom }, layout, viewport);
}

/**
 * Zoom after the screen changes width (the phone turned). At the page width
 * it stays at the page width: turning sideways gives a bigger page. Zoomed in,
 * the text keeps its size and the wider screen shows more of each line.
 */
export function zoomAfterResize(zoom: number, oldWidth: number, newWidth: number) {
  if (zoom <= 1.01 || oldWidth <= 0 || newWidth <= 0) return zoom;
  return clamp(zoom * (oldWidth / newWidth), 1, MAX_ZOOM);
}
