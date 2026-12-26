import { LayoutGrid, LayoutList, List } from "lucide-react";
import type { TranslationKey } from "../../../i18n";
import type { GridDensity, LibraryViewMode } from "./BookGrid/gridDensity";

/** From the one that shows the least of a cover to the one that shows the most. */
export const VIEW_MODES: Array<{ mode: LibraryViewMode; label: TranslationKey; Icon: typeof List }> = [
  { mode: "list", label: "library:page.viewList", Icon: List },
  { mode: "tiles", label: "library:page.viewTiles", Icon: LayoutList },
  { mode: "grid", label: "library:page.viewGrid", Icon: LayoutGrid },
];
export const DENSITIES: GridDensity[] = ["compact", "comfortable", "large"];

/** The one after it, and after the last the first. */
export function nextIn<T>(options: readonly T[], current: T): T {
  return options[(options.indexOf(current) + 1) % options.length]!;
}

/**
 * One turn of the wheel with Ctrl, as in a file manager: the sizes of a view
 * come one after the other, and past the last one starts the next view.
 */
export function zoomView(mode: LibraryViewMode, density: GridDensity, step: 1 | -1): { mode: LibraryViewMode; density: GridDensity } | null {
  const steps = VIEW_MODES.flatMap((view) => DENSITIES.map((size) => ({ mode: view.mode, density: size })));
  return steps[steps.findIndex((at) => at.mode === mode && at.density === density) + step] ?? null;
}
