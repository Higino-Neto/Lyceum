/** Book format detection from file names. No heavy imports: safe for fast CLI paths. */
import path from "node:path";
import type { BookFormat } from "../schema/types";

export function inferBookFormatFromPath(filePath: string): BookFormat | null {
  const lowerPath = filePath.toLowerCase();
  if (lowerPath.endsWith(".kepub.epub")) return "epub";
  if (lowerPath.endsWith(".fb2.zip")) return "fb2";
  if (lowerPath.endsWith(".htm")) return "html";
  if (lowerPath.endsWith(".markdown")) return "md";
  const extension = path.extname(lowerPath).replace(/^\./, "");
  const known: BookFormat[] = [
    "pdf",
    "epub",
    "docx",
    "html",
    "cbz",
    "mobi",
    "azw",
    "azw3",
    "azw4",
    "kfx",
    "prc",
    "txt",
    "fb2",
    "cbr",
    "lyceum",
    "md",
    "odt",
    "rtf",
    "htmlz",
    "fbz",
  ];

  return known.includes(extension as BookFormat) ? extension as BookFormat : null;
}
