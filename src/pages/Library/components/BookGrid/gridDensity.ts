export type GridDensity = "compact" | "comfortable" | "large";

/** How the library shows its books. */
export type LibraryViewMode = "grid" | "tiles" | "list";

/** Small covers with the text beside them; the row height carries the gap. */
export const TILE_DENSITY: Record<GridDensity, { minWidth: number; rowHeight: number; gap: number }> = {
  compact: { minWidth: 220, rowHeight: 88, gap: 8 },
  comfortable: { minWidth: 270, rowHeight: 88, gap: 8 },
  large: { minWidth: 340, rowHeight: 90, gap: 10 },
};

/** Card measures of each density of the library grid. */
export const GRID_DENSITY: Record<GridDensity, { minWidth: number; rowHeight: number; gap: number }> = {
  compact: { minWidth: 144, rowHeight: 238, gap: 16 },
  comfortable: { minWidth: 178, rowHeight: 292, gap: 16 },
  large: { minWidth: 220, rowHeight: 374, gap: 24 },
};
