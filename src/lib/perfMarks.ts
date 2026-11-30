/**
 * Named performance milestones (first render, book on screen...). Each mark is
 * recorded once per page load, costs nothing measurable, and is read by
 * scripts/perf/bench.mjs through the DevTools protocol to compare builds.
 */
const recorded = new Set<string>();

export type PerfMark =
  | "lyceum:first-render"
  | "lyceum:epub-rendered"
  | "lyceum:pdf-document-ready"
  | "lyceum:learning-rendered"
  | "lyceum:library-rendered";

/** Marks that may repeat (e.g. every time the library grid shows up). */
const REPEATABLE = new Set<PerfMark>(["lyceum:library-rendered"]);

export function markPerf(name: PerfMark) {
  if (recorded.has(name) && !REPEATABLE.has(name)) return;
  recorded.add(name);
  try {
    performance.mark(name);
  } catch {
    // Marks are diagnostics only.
  }
}
