import JSZip from "jszip";
import type { DocxConversion } from "./convert";

/**
 * EPUB 3 from a converted Word document, without Node: the phone builds its
 * books with this (the desktop goes through the .lyceum package instead).
 * `toXhtml` turns one HTML document into well-formed XHTML; in a browser,
 * DOMParser("text/html") + XMLSerializer does it.
 */
export interface DocxEpubOptions {
  toXhtml(html: string): string;
  title?: string;
  identifier?: string;
}

function escapeXml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function chapterFile(index: number) {
  return `chapter-${String(index + 1).padStart(3, "0")}.xhtml`;
}

function collectIds(html: string) {
  return Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]!);
}

export async function buildDocxEpub(conversion: DocxConversion, options: DocxEpubOptions): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
  zip.file("META-INF/container.xml", `<?xml version="1.0" encoding="UTF-8"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`);

  const title = options.title || conversion.metadata.title || "Documento";
  const language = conversion.metadata.language || "und";
  const chapters = conversion.chapters.length ? conversion.chapters : [{ title, html: "<p></p>" }];

  // Footnotes live in their chapter, but endnotes and cross-references can
  // point into another one: give such links the target file.
  const owner = new Map<string, number>();
  chapters.forEach((chapter, index) => collectIds(chapter.html).forEach((id) => owner.has(id) || owner.set(id, index)));
  const relink = (html: string, own: number) => html.replace(/\shref="#([^"]+)"/g, (match, anchor: string) => {
    const target = owner.get(anchor);
    return target !== undefined && target !== own ? ` href="${chapterFile(target)}#${anchor}"` : match;
  });

  const manifest: string[] = [];
  const spine: string[] = [];
  chapters.forEach((chapter, index) => {
    const chapterTitle = chapter.title || title;
    // No default xmlns here: serializing an HTML DOM adds it, and a second copy is malformed XML.
    const html = `<!DOCTYPE html><html xmlns:epub="http://www.idpf.org/2007/ops" lang="${escapeXml(language)}"><head><meta charset="utf-8" /><title>${escapeXml(chapterTitle)}</title><link rel="stylesheet" type="text/css" href="../${conversion.stylesheetHref}" /></head><body>${relink(chapter.html, index)}</body></html>`;
    zip.file(`OEBPS/text/${chapterFile(index)}`, options.toXhtml(html));
    manifest.push(`<item id="c${index + 1}" href="text/${chapterFile(index)}" media-type="application/xhtml+xml"/>`);
    spine.push(`<itemref idref="c${index + 1}"/>`);
  });
  conversion.resources.forEach((resource, index) => {
    // A plain copy: the data may come from another realm (TextEncoder in a test DOM), which JSZip rejects.
    zip.file(`OEBPS/${resource.href}`, Uint8Array.from(resource.data));
    manifest.push(`<item id="r${index + 1}" href="${escapeXml(resource.href)}" media-type="${resource.mediaType}"/>`);
  });

  // Navigation: the converter's TOC (headings by level), or one entry per chapter.
  const entries = conversion.toc.length
    ? conversion.toc.map((entry) => ({ title: entry.title, href: `text/${chapterFile(entry.chapterIndex)}${entry.anchor ? `#${entry.anchor}` : ""}`, level: entry.level }))
    : chapters.map((chapter, index) => ({ title: chapter.title || `${title} ${index + 1}`, href: `text/${chapterFile(index)}`, level: 1 }));
  let nav = "";
  let depth = 0;
  for (const entry of entries) {
    const level = Math.max(1, Math.min(entry.level, depth + 1));
    if (level > depth) nav += "<ol>".repeat(level - depth);
    else nav += "</li>" + "</ol></li>".repeat(depth - level);
    nav += `<li><a href="${escapeXml(entry.href)}">${escapeXml(entry.title)}</a>`;
    depth = level;
  }
  nav += "</li></ol>".repeat(depth);
  zip.file("OEBPS/nav.xhtml", `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${escapeXml(language)}"><head><meta charset="utf-8" /><title>${escapeXml(title)}</title></head><body><nav epub:type="toc" id="toc">${nav || "<ol><li><a href=\"text/chapter-001.xhtml\">" + escapeXml(title) + "</a></li></ol>"}</nav></body></html>`);
  manifest.push(`<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>`);

  const metadata = conversion.metadata;
  const identifier = options.identifier || `urn:lyceum:docx:${Date.now().toString(36)}`;
  const modified = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  zip.file("OEBPS/content.opf", `<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">${escapeXml(identifier)}</dc:identifier><dc:title>${escapeXml(title)}</dc:title><dc:language>${escapeXml(language)}</dc:language>${metadata.author ? `<dc:creator>${escapeXml(metadata.author)}</dc:creator>` : ""}${metadata.description ? `<dc:description>${escapeXml(metadata.description)}</dc:description>` : ""}<meta property="dcterms:modified">${modified}</meta></metadata><manifest>${manifest.join("")}</manifest><spine>${spine.join("")}</spine></package>`);
  return zip.generateAsync({ type: "uint8array", mimeType: "application/epub+zip" });
}
