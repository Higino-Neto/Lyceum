export type GridDensity = "compact" | "comfortable" | "large";

/** Card measures of each density of the library grid. */
export const GRID_DENSITY: Record<GridDensity, { minWidth: number; rowHeight: number; gap: number }> = {
  compact: { minWidth: 144, rowHeight: 238, gap: 16 },
  comfortable: { minWidth: 178, rowHeight: 292, gap: 16 },
  large: { minWidth: 220, rowHeight: 374, gap: 24 },
};
