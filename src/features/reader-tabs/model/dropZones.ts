import type { DropZone } from "./tabsModel";

export type DropTarget = DropZone | "strip" | "outside";

export interface Point {
  x: number;
  y: number;
}

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Share of the reading area, on each side, that means "split to this side". */
export const EDGE_ZONE_RATIO = 0.28;
const STRIP_SLOP = 16;

function contains(box: Box, point: Point, slop = 0): boolean {
  return point.x >= box.left - slop && point.x <= box.right + slop && point.y >= box.top - slop && point.y <= box.bottom + slop;
}

/**
 * Where a dragged tab would land: back on the strip (reorder), on one of the
 * reading-area zones, or outside the window (new window). `null` means the
 * pointer is over other chrome and the drop does nothing.
 */
export function resolveDropTarget(
  pointer: Point,
  areas: { strip: Box | null; stage: Box | null; viewport: { width: number; height: number } },
): DropTarget | null {
  const { viewport } = areas;
  if (pointer.x < 0 || pointer.y < 0 || pointer.x > viewport.width || pointer.y > viewport.height) {
    return "outside";
  }
  if (areas.strip && contains(areas.strip, pointer, STRIP_SLOP)) {
    return "strip";
  }
  if (areas.stage && contains(areas.stage, pointer)) {
    const width = areas.stage.right - areas.stage.left;
    if (width <= 0) return "center";
    const relative = (pointer.x - areas.stage.left) / width;
    if (relative < EDGE_ZONE_RATIO) return "left";
    if (relative > 1 - EDGE_ZONE_RATIO) return "right";
    return "center";
  }
  return null;
}
