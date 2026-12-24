import { createLucideIcon } from "lucide-react";

/**
 * Lyceum's own icons, drawn on lucide's 24px grid with the same stroke so
 * they sit next to the rest of the sidebar.
 */

/** Conversion: one document turns into another (two pages with arrows between them). */
export const FileConvert = createLucideIcon("FileConvert", [
  ["path", { d: "M9 2H4a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h5a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2Z", key: "source" }],
  ["path", { d: "M20 10h-5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h5a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2Z", key: "target" }],
  ["path", { d: "M15 2h1a3 3 0 0 1 3 3v2", key: "arrow-out" }],
  ["path", { d: "m21 5-2 2-2-2", key: "head-out" }],
  ["path", { d: "M9 22H8a3 3 0 0 1-3-3v-2", key: "arrow-back" }],
  ["path", { d: "m3 19 2-2 2 2", key: "head-back" }],
]);

/** PDF Builder: a page being assembled from others (stacked pages and a plus). */
export const PageBuilder = createLucideIcon("PageBuilder", [
  ["path", { d: "M8 6V4a2 2 0 0 1 2-2h7l4 4v11a2 2 0 0 1-2 2h-1", key: "back" }],
  ["rect", { x: "3", y: "6", width: "13", height: "16", rx: "2", key: "front" }],
  ["path", { d: "M9.5 11v6", key: "plus-v" }],
  ["path", { d: "M6.5 14h6", key: "plus-h" }],
]);

/** Riffle: the pages of a book fanned out from its spine. */
export const Riffle = createLucideIcon("Riffle", [
  ["path", { d: "M12 21V8", key: "spine" }],
  ["path", { d: "M12 21C9 18.5 5.5 18 2 18.5V6.5C5.5 6 9 6 12 8", key: "left" }],
  ["path", { d: "M12 8c1-3 3.5-5 6.5-6v11.5C15.5 15 13 17.5 12 21", key: "leaf-up" }],
  ["path", { d: "M18.5 6.3c1.2-.2 2.3-.3 3.5-.3v12.5c-3.500-.5-7 0-10 2.500", key: "leaf-down" }],
]);
