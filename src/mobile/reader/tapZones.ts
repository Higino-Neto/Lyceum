export type TapAction = "previous" | "next" | "toggle";

/**
 * Same tap grammar for every format: the outer fifths turn pages, everything
 * else (top area included) shows or hides the reader menu.
 */
export function tapAction(x: number, width: number, options: { pagedEdges: boolean }): TapAction {
  if (!options.pagedEdges || width <= 0) return "toggle";
  const ratio = x / width;
  if (ratio < 0.2) return "previous";
  if (ratio > 0.8) return "next";
  return "toggle";
}

/** Clicks that belong to the document (links, form fields, reader UI) never toggle the menu. */
export function isInteractiveTarget(target: Element | null) {
  return Boolean(target?.closest("a, button, input, textarea, select, label, [role='button'], .annotationLayer :is(a, section)"));
}
