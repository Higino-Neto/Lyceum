import type { PlaceHint } from "../../src/core/page-reader/lines";

/** Where the EPUB reader left a book never opened as pages. */
export function placeLeftByEpubReader(annotations: string | null | undefined): PlaceHint | null {
  try {
    const left = JSON.parse(annotations || "null") as Record<string, unknown> | null;
    if (!left || typeof left !== "object" || Array.isArray(left)) return null;
    const number = (key: string) => (typeof left[key] === "number" && Number.isFinite(left[key]) ? left[key] as number : undefined);
    const hint = {
      section: number("sectionIndex"),
      sections: number("totalSections"),
      sectionProgress: number("sectionProgress"),
      percentage: number("percentage"),
    };
    return hint.section === undefined && hint.percentage === undefined ? null : hint;
  } catch {
    return null;
  }
}
