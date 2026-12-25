/** The ISBN printed in a book: its first and last pages, where the imprint is. Runs in a worker. */
import fs from "node:fs";
import path from "node:path";
import AdmZip from "adm-zip";
import { isValidIsbn } from "../../src/api/bookCatalogs";
import { loadPdfJs } from "../../src/lib/lyceum/pdf/pageRenderer";

const FIRST_PAGES = 12;
const LAST_PAGES = 4;

/** Every valid ISBN of a text, the ones named as such first and the electronic edition before the others. */
export function isbnsInText(text: string): string[] {
  const found: Array<{ isbn: string; score: number }> = [];
  for (const match of text.matchAll(/(?<![\d-])(?:97[89][-\s–]?)?\d(?:[-\s–]?\d){8}[-\s–]?[\dXx](?![\d-])/g)) {
    const isbn = match[0].replace(/[^\dXx]/g, "").toUpperCase();
    if (!isValidIsbn(isbn)) continue;
    const before = text.slice(Math.max(0, match.index - 60), match.index);
    const after = text.slice(match.index + match[0].length, match.index + match[0].length + 30);
    const named = /ISBN/i.test(before);
    // Ten digits without the name are usually a phone or a record number.
    if (!named && isbn.length === 10) continue;
    found.push({ isbn, score: (named ? 2 : 0) + (/e-?book|digital|epub|eletr[oô]nic|electr[oó]nic/i.test(`${before.slice(-25)} ${after}`) ? 1 : 0) });
  }
  return [...new Set(found.sort((a, b) => b.score - a.score).map((entry) => entry.isbn))];
}

function epubText(filePath: string): string {
  const zip = new AdmZip(filePath);
  const entries = new Map(zip.getEntries().map((entry) => [entry.entryName, entry]));
  const root = /full-path\s*=\s*["']([^"']+)["']/.exec(entries.get("META-INF/container.xml")?.getData().toString("utf8") ?? "")?.[1];
  const opf = root ? entries.get(root)?.getData().toString("utf8") ?? "" : "";
  const items = new Map(Array.from(opf.matchAll(/<(?:opf:)?item\b[^>]*>/gi), ([tag]) => [
    /\bid\s*=\s*["']([^"']+)["']/.exec(tag)?.[1], /\bhref\s*=\s*["']([^"']+)["']/.exec(tag)?.[1],
  ]));
  const spine = Array.from(opf.matchAll(/<(?:opf:)?itemref\b[^>]*\bidref\s*=\s*["']([^"']+)["']/gi), (match) => items.get(match[1])).filter(Boolean) as string[];
  const chosen = [...new Set([...spine.slice(0, FIRST_PAGES), ...spine.slice(-LAST_PAGES)])];
  const base = path.posix.dirname(root ?? "");
  return chosen.map((href) => entries.get(path.posix.join(base, decodeURIComponent(href)))?.getData().toString("utf8") ?? "")
    .join("\n").replace(/<style[\s\S]*?<\/style>|<[^>]+>/gi, " ").replace(/&nbsp;|&#160;/g, " ");
}

async function pdfText(filePath: string): Promise<string> {
  const pdfjs = await loadPdfJs();
  const document = await pdfjs.getDocument({ data: new Uint8Array(await fs.promises.readFile(filePath)), isEvalSupported: false, disableFontFace: true }).promise;
  try {
    const pages = new Set<number>();
    for (let page = 1; page <= Math.min(FIRST_PAGES, document.numPages); page += 1) pages.add(page);
    for (let page = Math.max(1, document.numPages - LAST_PAGES + 1); page <= document.numPages; page += 1) pages.add(page);
    const texts: string[] = [];
    for (const number of pages) {
      const page = await document.getPage(number);
      const content = await page.getTextContent();
      texts.push(content.items.map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : "") : "")).join(""));
      page.cleanup();
    }
    return texts.join("\n");
  } finally {
    await document.destroy();
  }
}

export async function findIsbnInBook(filePath: string, fileType: string | null | undefined): Promise<string | null> {
  const type = (fileType || path.extname(filePath).slice(1)).toLowerCase();
  const text = type === "epub" ? epubText(filePath)
    : type === "pdf" ? await pdfText(filePath)
      : ["txt", "md", "html", "fb2"].includes(type) ? (await fs.promises.readFile(filePath, "utf8")).slice(0, 60_000).replace(/<[^>]+>/g, " ") : "";
  return isbnsInText(text)[0] ?? null;
}
