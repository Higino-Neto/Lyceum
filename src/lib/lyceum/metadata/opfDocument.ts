/**
 * A standalone OPF 2.0 package document carrying a book's metadata, for
 * export (`lyceum meta --to-opf`) and exchange with other tools. Read back
 * with `readOpfMetadata`.
 */
import crypto from "node:crypto";
import { escapeXml, normalizeIsbn, splitAuthors, splitSubjects, type BookFileMetadataFields } from "./formats";
import {
  LEGACY_AUTHOR_SORT_META,
  LEGACY_RATING_META,
  LEGACY_SERIES_INDEX_META,
  LEGACY_SERIES_META,
  LEGACY_TITLE_SORT_META,
} from "./interopKeys";

export interface OpfDocumentOptions {
  /** Relative href of a cover image written next to the OPF. */
  coverHref?: string;
  coverMediaType?: string;
  /** Stable identifier for the package; a random UUID when absent. */
  uuid?: string;
}

export function buildOpfDocument(fields: BookFileMetadataFields, options: OpfDocumentOptions = {}): string {
  const uuid = options.uuid || crypto.randomUUID();
  const lines: string[] = [];
  const element = (tag: string, value: string | undefined, attributes = "") => {
    const text = value?.trim();
    if (text) lines.push(`    <dc:${tag}${attributes}>${escapeXml(text)}</dc:${tag}>`);
  };
  const meta = (name: string, value: string | number | undefined) => {
    if (value === undefined || String(value).trim() === "") return;
    lines.push(`    <meta name="${escapeXml(name)}" content="${escapeXml(String(value).trim())}"/>`);
  };

  lines.push(`    <dc:identifier id="uuid_id" opf:scheme="uuid">${escapeXml(uuid)}</dc:identifier>`);
  if (fields.identifier && fields.identifier !== uuid) element("identifier", fields.identifier);
  const isbn = normalizeIsbn(fields.isbn) || fields.isbn?.trim();
  element("identifier", isbn, ` opf:scheme="ISBN"`);
  element("identifier", fields.asin, ` opf:scheme="AMAZON"`);
  for (const [scheme, value] of Object.entries(fields.schemeIdentifiers ?? {})) {
    element("identifier", value, ` opf:scheme="${escapeXml(scheme.toUpperCase())}"`);
  }
  element("title", fields.title || "Unknown");
  const authors = splitAuthors(fields.author);
  authors.forEach((author, index) => {
    const fileAs = index === 0 && fields.authorSort ? ` opf:file-as="${escapeXml(fields.authorSort)}"` : "";
    element("creator", author, ` opf:role="aut"${fileAs}`);
  });
  element("description", fields.description);
  element("publisher", fields.publisher);
  element("date", fields.publishDate);
  element("language", fields.language || "und");
  for (const subject of splitSubjects(fields.subject)) element("subject", subject);
  meta(LEGACY_AUTHOR_SORT_META, fields.authorSort);
  meta(LEGACY_TITLE_SORT_META, fields.titleSort);
  if (fields.series?.trim()) {
    meta(LEGACY_SERIES_META, fields.series);
    meta(LEGACY_SERIES_INDEX_META, fields.seriesIndex || "1");
  }
  if (fields.rating && fields.rating > 0) meta(LEGACY_RATING_META, Math.min(10, fields.rating));
  if (options.coverHref) meta("cover", "cover");

  const manifest = options.coverHref
    ? `\n  <manifest>\n    <item id="cover" href="${escapeXml(options.coverHref)}" media-type="${escapeXml(options.coverMediaType || "image/jpeg")}"/>\n  </manifest>`
    : "\n  <manifest/>";
  const guide = options.coverHref
    ? `\n  <guide>\n    <reference type="cover" title="Cover" href="${escapeXml(options.coverHref)}"/>\n  </guide>`
    : "";
  return `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="uuid_id" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">
${lines.join("\n")}
  </metadata>${manifest}
  <spine/>${guide}
</package>
`;
}

/** Cover href declared by an OPF (manifest cover-image / meta cover / guide), if any. */
export function opfCoverHref(opf: string): string | undefined {
  const attr = (source: string, name: string) => source.match(new RegExp(`\\b${name}\\s*=\\s*(["'])(.*?)\\1`, "i"))?.[2];
  const items = Array.from(opf.matchAll(/<(?:opf:)?item\b([^>]*)>/gi)).map((match) => match[1]!);
  const byProperty = items.find((item) => (attr(item, "properties") || "").split(/\s+/).includes("cover-image"));
  if (byProperty) return attr(byProperty, "href");
  const coverMeta = opf.match(/<meta\b(?=[^>]*\bname\s*=\s*["']cover["'])[^>]*>/i)?.[0];
  const coverId = coverMeta ? attr(coverMeta, "content") : undefined;
  const byId = coverId ? items.find((item) => attr(item, "id") === coverId) : undefined;
  if (byId) return attr(byId, "href");
  const reference = opf.match(/<reference\b(?=[^>]*\btype\s*=\s*["']cover["'])[^>]*>/i)?.[0];
  const href = reference ? attr(reference, "href") : undefined;
  return href && /\.(jpe?g|png|gif|webp)$/i.test(href) ? href : undefined;
}
