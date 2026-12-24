import JSZip from "jszip";
import { deflateSync } from "node:zlib";
import { looksLikeFont } from "../epub/fontObfuscation";
import { parseXmlDocument, serializeXml } from "../dom/sharedDom";
import { rewriteXml } from "../dom/xmlStream";
import { countWords } from "../epub/htmlSanitizer";
import { renderDefaultCss } from "../../pdf-to-epub/html";
import type { LyceumBookMetadata, LyceumTextualContent, LyceumTextualResource } from "../schema/types";
import { renderKindleDefaultCss, sanitizeCss } from "../epub/cssSanitizer";
import { normalizeKindleFontSizes } from "../kindle/fontSizes";
import { untitledChapterTitle } from "../pagination/pageLabel";
import { escapeXml, extractBodyHtml, isPlaceholderTitle, normalizeHtmlEntitiesForXhtml, stripHtml } from "../textual";

interface PdbRecord {
  data: Uint8Array;
}

interface TagMeta {
  number: number;
  valuesPerEntry: number;
  mask: number;
}

interface SkeletonEntry {
  label: string;
  startPos: number;
  length: number;
  chunkCount: number;
}

interface FragmentEntry {
  insertPos: number;
  selector: string;
  fileNumber: number;
  sequenceNumber: number;
  startPos: number;
  length: number;
}

interface InternalLinkTarget {
  chapterHref: string;
  fragment: string;
}

interface InternalLinkReference {
  placeholder: string;
  target: InternalLinkTarget;
}

interface KindlePosition {
  sequenceNumber: number;
  offset: number;
}

interface Kf8BuildResult {
  textRecords: PdbRecord[];
  textLength: number;
  /** Words of visible text in the KF8 flow (heads excluded), for the loss check. */
  textWords: number;
  htmlLength: number;
  totalTextLength: number;
  extraDataFlags: number;
  fdst: Uint8Array;
  fragmentIndx: Uint8Array[];
  fragmentCncx: Uint8Array[];
  skeletonIndx: Uint8Array[];
  ncxIndx: Uint8Array[];
  ncxCncx: Uint8Array[];
  datp: Uint8Array;
  sourceEpub: Uint8Array;
  skeletonCount: number;
  fragmentCount: number;
  maxFragmentLength: number;
  tbsRecordCount: number;
  tbsByteCount: number;
  unsupportedResourceCount: number;
  unresolvedInternalLinkCount: number;
  pageOffsets: number[];
  unresolvedPageCount: number;
}

interface ImageResourceRecord {
  resource: LyceumTextualResource;
  /** Record payload: the image bytes, or a FONT record. */
  data: Uint8Array;
  embedIndex: number;
  /** MIME label of the kindle:embed reference ("image" or a font type). */
  mime: string;
}

interface TextRecordPayload {
  raw: Uint8Array;
  /** The rest of a character that starts in this record. */
  overlap: Uint8Array;
}

interface NcxTbsEntry {
  index: number;
  start: number;
  length: number;
  depth: number;
  label: string;
  parent?: number;
  firstChild?: number;
  lastChild?: number;
}

interface NcxIndexEntry extends NcxTbsEntry {
  title: string;
  labelBytes: Uint8Array;
  labelOffset: number;
  posFid: [number, number];
}

interface FilledTbsEntry extends NcxTbsEntry {
  action: "starts" | "spans" | "ends" | "completes";
  startOffset: number;
  lengthOffset: number;
  textRecordLength: number;
}

export interface Azw3BuildOptions {
  metadata: LyceumBookMetadata;
  textual: LyceumTextualContent;
  /**
   * Enable only if you want source EPUB roundtrip support.
   * For very large books with many images this can make the AZW3 much bigger.
   */
  embedSource?: boolean;
  /**
   * "kindle" (default): publisher font sizes become relative so the Kindle's
   * font-size setting works. "original": keep the book's CSS sizes as-is.
   */
  fontSizes?: "kindle" | "original";
}

export interface Azw3BuildResult {
  buffer: ArrayBuffer;
  /** PalmDB name written to the file (the APNX "acr"). */
  pdbName: string;
  /**
   * Byte offset in the uncompressed text stream of each page in
   * `textual.pageMap`, in page order. Empty when the book has no page map.
   */
  pageOffsets: number[];
  stats: {
    chapterCount: number;
    textRecordCount: number;
    recordCount: number;
    rawTextBytes: number;
    htmlLength: number;
    totalTextLength: number;
    extraDataFlags?: number;
    skeletonCount: number;
    fragmentCount: number;
    maxFragmentLength?: number;
    tbsRecordCount?: number;
    tbsByteCount?: number;
    textPaddingBytes?: number;
    fdstRecord: number;
    fragmentIndexRecord: number;
    skeletonIndexRecord: number;
    ncxIndexRecord: number;
    datpRecord: number;
    flisRecord: number;
    fcisRecord: number;
    srcsRecord: number | null;
    compressedTextBytes?: number;
    compressionRatio?: number;
    anchorOffsetCount?: number;
    imageResourceCount?: number;
    coverImageOffset?: number | null;
    thumbnailImageOffset?: number | null;
  } & Record<string, number | string | boolean | null | undefined>;
}

const TEXT_RECORD_SIZE = 4096;
const KF8_CHUNK_SIZE = 8192;
const TAG_OPEN = 0x3c;
const TAG_CLOSE = 0x3e;
const PALMDOC_HEADER_LENGTH = 16;
const MOBI_HEADER_LENGTH = 264;
const MOBI_HEADER_OFFSET = PALMDOC_HEADER_LENGTH;
const INDX_HEADER_LENGTH = 192;
const PDB_EPOCH = Date.UTC(1904, 0, 1);
const NULL_INDEX = 0xffffffff;
const MOBI_EXTH_FLAGS = 0x00000040;
const END_TAG = 1;
const PALMDOC_COMPRESSION = 2;

function encodeUtf8(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

function decodeUtf8(value: Uint8Array): string {
  return new TextDecoder().decode(value);
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const totalLength = parts.reduce((sum, part) => sum + part.length, 0);
  const output = new Uint8Array(totalLength);
  let offset = 0;

  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }

  return output;
}

function padToFour(value: Uint8Array): Uint8Array {
  const padding = (4 - (value.length % 4)) % 4;
  if (padding === 0) return value;
  return concatBytes([value, new Uint8Array(padding)]);
}

function writeAscii(buffer: Uint8Array, offset: number, value: string): void {
  for (let index = 0; index < value.length; index += 1) {
    buffer[offset + index] = value.charCodeAt(index) & 0xff;
  }
}

function writeUInt32BE(value: number): Uint8Array {
  const output = new Uint8Array(4);
  new DataView(output.buffer).setUint32(0, value >>> 0, false);
  return output;
}

function put32(buffer: Uint8Array, offset: number, value: number): void {
  new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength).setUint32(offset, value >>> 0, false);
}

function clampPdbName(value: string): string {
  // eslint-disable-next-line no-control-regex
  const clean = value.replace(/[\x00-\x1f]/g, " ").trim() || "Lyceum Book";
  const encoded = encodeUtf8(clean);

  if (encoded.length <= 31) return clean;

  let output = "";
  for (const char of clean) {
    const next = output + char;
    if (encodeUtf8(next).length > 31) break;
    output = next;
  }

  return output || "Lyceum Book";
}

function pdbTimestamp(date = new Date()): number {
  return Math.max(0, Math.floor((date.getTime() - PDB_EPOCH) / 1000));
}

function deterministicId(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function bookIdentifierSeed(metadata: LyceumBookMetadata): string {
  return [
    metadata.identifier,
    metadata.isbn,
    metadata.title,
    metadata.author,
    metadata.publisher,
    metadata.publishDate,
  ].filter(Boolean).join(":");
}

function generateStableIdentifier(seed: string): string {
  const value = deterministicId(seed || "lyceum");
  return `urn:uuid:00000000-0000-4000-8000-${value.toString(16).padStart(12, "0")}`;
}

function normalizeLanguage(language?: string): string {
  return language || "und";
}

function metadataString(value: string | string[] | number | undefined): string | undefined {
  if (Array.isArray(value)) return value.map((item) => item.trim()).filter(Boolean).join("; ") || undefined;
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : undefined;
  return value?.trim() || undefined;
}

function splitAuthors(value: string | undefined): string[] {
  return (value || "").split(/\s*(?:&|;)\s*/).map((item) => item.trim()).filter(Boolean);
}

/** "pt-BR" -> "pt": the EXTH language is an ISO 639 code. */
function primaryLanguage(language?: string): string {
  return normalizeLanguage(language).split(/[-_]/)[0].toLowerCase() || "en";
}

function metadataSubjects(value: LyceumBookMetadata["subject"]): string[] {
  if (!value) return [];
  if (Array.isArray(value)) return value.map((item) => item.trim()).filter(Boolean);
  return value.split(";").map((item) => item.trim()).filter(Boolean);
}

function localeCode(language?: string): number {
  const lang = normalizeLanguage(language).toLowerCase();
  if (lang.startsWith("pt")) return 0x00000416;
  if (lang.startsWith("en")) return 0x00000409;
  if (lang.startsWith("es")) return 0x00000c0a;
  if (lang.startsWith("fr")) return 0x0000040c;
  if (lang.startsWith("de")) return 0x00000407;
  if (lang.startsWith("it")) return 0x00000410;
  return 0x00000409;
}

function sanitizeXmlId(value: string, fallback: string): string {
  const clean = value
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "-")
    .replace(/^-+/, "")
    .replace(/-+$/, "");

  return clean || fallback;
}

function buildChapterId(index: number): string {
  return `chapter-${String(index + 1).padStart(4, "0")}`;
}

/** KF8 resource reference; the index is 1-based and base-32 encoded (0010 = 32). */
function kindleEmbedHref(index: number, mime = "image"): string {
  return `kindle:embed:${encodeBase32(index, 4)}?mime=${mime}`;
}

const FONT_MEDIA_TYPES = new Set([
  "font/ttf", "font/otf", "font/sfnt", "font/woff", "font/woff2", "application/x-font-ttf", "application/x-font-truetype",
  "application/x-font-opentype", "application/font-sfnt", "application/vnd.ms-opentype", "application/font-woff", "application/x-font-otf",
]);

function isFontResource(resource: LyceumTextualResource) {
  return FONT_MEDIA_TYPES.has(resource.mediaType.toLowerCase()) || /\.(?:ttf|otf|woff2?)$/i.test(resource.href);
}

function fontMime(resource: LyceumTextualResource) {
  if (/woff2/i.test(resource.mediaType) || /\.woff2$/i.test(resource.href)) return "font/woff2";
  if (/woff/i.test(resource.mediaType) || /\.woff$/i.test(resource.href)) return "font/woff";
  if (/otf|opentype/i.test(resource.mediaType) || /\.otf$/i.test(resource.href)) return "font/otf";
  return "font/ttf";
}

/**
 * KF8 FONT record: "FONT", then big-endian uncompressed size, flags
 * (bit 0: zlib-compressed, bit 1: XOR-obfuscated), data offset, XOR key
 * length and key offset, then the data. Fonts are written compressed and
 * not obfuscated.
 */
export function buildFontRecord(font: Uint8Array): Uint8Array {
  const compressed = new Uint8Array(deflateSync(font, { level: 9 }));
  const headerLength = 24;
  const record = new Uint8Array(headerLength + compressed.length);
  writeAscii(record, 0, "FONT");
  const view = new DataView(record.buffer);
  view.setUint32(4, font.length, false);
  view.setUint32(8, 0b1, false);
  view.setUint32(12, headerLength, false);
  view.setUint32(16, 0, false);
  view.setUint32(20, headerLength, false);
  record.set(compressed, headerLength);
  return record;
}

function encodeBase32(value: number, minDigits = 0): string {
  const chars = "0123456789ABCDEFGHIJKLMNOPQRSTUV";
  let output = "";
  let current = Math.max(0, value >>> 0);

  do {
    output = chars[current & 0x1f] + output;
    current >>>= 5;
  } while (current > 0);

  return output.padStart(minDigits, "0");
}

function kindlePosHref(position: KindlePosition): string {
  return `kindle:pos:fid:${encodeBase32(position.sequenceNumber, 4)}:off:${encodeBase32(position.offset, 10)}`;
}

function internalLinkPlaceholder(index: number): string {
  return `kindle:pos:fid:0000:off:${encodeBase32(index, 10)}`;
}

function firstHeadingText(value: string): string | undefined {
  const heading = value.match(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/i)?.[1];
  const text = heading ? stripHtml(heading) : "";
  return text || undefined;
}

function chapterTitle(chapter: LyceumTextualContent["chapters"][number], index: number, language?: string) {
  if (!isPlaceholderTitle(chapter.title)) return chapter.title;
  const heading = firstHeadingText(extractBodyHtml(chapter.xhtml));
  return isPlaceholderTitle(heading) ? untitledChapterTitle(index + 1, language) : heading!;
}

const KNOWN_NAMESPACES: Record<string, string> = {
  epub: "http://www.idpf.org/2007/ops",
  xlink: "http://www.w3.org/1999/xlink",
  m: "http://www.w3.org/1998/Math/MathML",
  mml: "http://www.w3.org/1998/Math/MathML",
  svg: "http://www.w3.org/2000/svg",
  ibooks: "http://vocabulary.itunes.apple.com/rdf/ibooks/vocabulary-extensions-1.0",
  opf: "http://www.idpf.org/2007/opf",
  dc: "http://purl.org/dc/elements/1.1/",
  xsi: "http://www.w3.org/2001/XMLSchema-instance",
};
const PREFIXED_NAME = /<\/?([A-Za-z][\w.-]*):[\w.-]+|\s([A-Za-z][\w.-]*):[\w.-]+\s*=/g;

function usedPrefixes(html: string): Set<string> {
  const prefixes = new Set<string>();
  for (const match of html.matchAll(PREFIXED_NAME)) {
    const prefix = (match[1] || match[2] || "").toLowerCase();
    if (prefix && prefix !== "xml" && prefix !== "xmlns") prefixes.add(prefix);
  }
  return prefixes;
}

/**
 * xmlns declarations for every known prefix a body fragment uses. Bodies are
 * cut out of their source documents, so declarations made on the source root
 * or on an ancestor (e.g. xmlns:xlink on <svg>) must be repeated here, or the
 * XML parse fails ("unbound namespace prefix").
 */
function namespaceDeclarations(html: string, always: string[] = ["epub"]): string {
  const prefixes = new Set([...always, ...usedPrefixes(html)]);
  return Array.from(prefixes)
    .filter((prefix) => KNOWN_NAMESPACES[prefix])
    .map((prefix) => ` xmlns:${prefix}="${KNOWN_NAMESPACES[prefix]}"`)
    .join("");
}

/** Drops attributes whose prefix is unknown (and would be unbound). */
function stripUnknownPrefixedAttributes(html: string): string {
  return html.replace(/\s([A-Za-z][\w.-]*):([\w.-]+)\s*=\s*("[^"]*"|'[^']*')/g, (match, prefix: string) => {
    const lower = prefix.toLowerCase();
    return lower === "xml" || lower === "xmlns" || KNOWN_NAMESPACES[lower] ? match : "";
  });
}

/**
 * The cover wrapper Gutenberg and common converters emit, <svg><image xlink:href/></svg>,
 * becomes a plain <img>: KF8 renders it reliably and it fits the screen.
 */
function unwrapSvgImages(html: string): string {
  return html.replace(/<svg\b[^>]*>\s*(?:<title>[^<]*<\/title>\s*)?<image\b([^>]*?)\/?>\s*(?:<\/image>\s*)?<\/svg>/gi, (match, attrs: string) => {
    const href = /(?:xlink:href|href)\s*=\s*("([^"]*)"|'([^']*)')/i.exec(attrs);
    const src = href?.[2] ?? href?.[3];
    return src ? `<img class="svg-image" src="${src}" alt="" />` : match;
  });
}

function isPreservedPageBody(bodyHtml: string): boolean {
  return /<img\b[^>]*\bclass\s*=\s*["'][^"']*\bpage-image\b/i.test(bodyHtml);
}

/**
 * Drops the invisible text layer pdf-to-epub adds under preserved page images
 * (for EPUB search/accessibility). Kindle's KF8 renderer ignores the tricks
 * that hide it and lays it out as a 1px-wide column, one word per line.
 */
export function stripPdfTextLayer(bodyHtml: string): string {
  return bodyHtml.replace(/<div\b[^>]*\bclass\s*=\s*["'][^"']*\bpage-text\b[^"']*["'][^>]*>[\s\S]*?<\/div>/gi, "");
}

function hrefPath(value: string): string {
  const raw = value.split("#")[0].split("?")[0].replace(/\\/g, "/");
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function dirname(value: string): string {
  const normalized = hrefPath(value);
  const slash = normalized.lastIndexOf("/");
  return slash >= 0 ? normalized.slice(0, slash) : "";
}

function normalizeContentPath(value: string): string {
  const parts = hrefPath(value).split("/");
  const output: string[] = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") output.pop();
    else output.push(part);
  }
  return output.join("/");
}

function resolveContentHref(baseHref: string, href: string): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("#")) return href;
  const base = dirname(baseHref);
  return normalizeContentPath(base ? `${base}/${href}` : href);
}

function normalizeLinkFragment(value: string): string {
  if (!value) return "";
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function resourceBytes(resource: LyceumTextualResource): Uint8Array | null {
  if (resource.data instanceof ArrayBuffer) return new Uint8Array(resource.data);
  if (resource.data) return new Uint8Array(resource.data.buffer, resource.data.byteOffset, resource.data.byteLength);
  return null;
}

function isKindleImageResource(resource: LyceumTextualResource): boolean {
  return ["image/jpeg", "image/png", "image/gif"].includes(resource.mediaType.toLowerCase());
}

function hasResourceProperty(resource: LyceumTextualResource, property: string): boolean {
  return Boolean(resource.properties?.split(/\s+/).includes(property));
}

function buildImageResources(textual: LyceumTextualContent): ImageResourceRecord[] {
  const resources = textual.resources || [];
  const images: ImageResourceRecord[] = [];

  for (const resource of resources) {
    const data = resourceBytes(resource);
    if (!data || data.length === 0 || !isKindleImageResource(resource)) continue;
    images.push({
      resource,
      data,
      embedIndex: images.length + 1,
      mime: "image",
    });
  }
  // Embedded fonts follow the images as FONT records.
  for (const resource of resources) {
    const data = resourceBytes(resource);
    if (!data || data.length === 0 || !isFontResource(resource) || !looksLikeFont(data)) continue;
    images.push({ resource, data: buildFontRecord(data), embedIndex: images.length + 1, mime: fontMime(resource) });
  }

  return images;
}

function imageEmbedMap(images: ImageResourceRecord[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const image of images) {
    map.set(normalizeContentPath(image.resource.href).toLowerCase(), image.embedIndex);
  }
  return map;
}

function embedMimeMap(images: ImageResourceRecord[]): Map<number, string> {
  return new Map(images.map((image) => [image.embedIndex, image.mime]));
}

function buildKf8Css(textual: LyceumTextualContent, fontSizes: "kindle" | "original" = "kindle"): string {
  const resources = textual.resources || [];
  const cssResources = new Map<string, string>();
  const embedResources = buildImageResources(textual);
  const embeds = imageEmbedMap(embedResources);
  const mimes = embedMimeMap(embedResources);

  for (const resource of resources) {
    if (resource.mediaType.toLowerCase() !== "text/css") continue;
    const data = resourceBytes(resource);
    if (!data) continue;
    cssResources.set(normalizeContentPath(resource.href).toLowerCase(), decodeUtf8(data));
  }

  const parts = [renderKindleDefaultCss()];
  for (const resource of resources) {
    if (resource.mediaType.toLowerCase() !== "text/css") continue;
    const css = cssResources.get(normalizeContentPath(resource.href).toLowerCase());
    if (!css) continue;
    const sanitized = sanitizeCss(css, {
      resolveImport: (href) => cssResources.get(resolveContentHref(resource.href, href).toLowerCase()),
      rewriteUrl: (href) => {
        const embed = embeds.get(resolveContentHref(resource.href, href).toLowerCase());
        return embed ? kindleEmbedHref(embed, mimes.get(embed)) : undefined;
      },
    });
    if (sanitized.css) parts.push(sanitized.css);
  }

  // Preserved PDF pages: one image per screen, scaled to fit, last so it wins
  // over the fixed-layout EPUB rules (height:100%, absolute positioning).
  if (textual.chapters.some((chapter) => isPreservedPageBody(chapter.xhtml))) {
    parts.push([
      "section.page { margin: 0; padding: 0; text-align: center; page-break-after: always; }",
      "img.page-image { display: block; width: auto; height: auto; max-width: 100%; max-height: 100%; margin: 0 auto; }",
    ].join("\n"));
  }

  const css = parts.join("\n");
  return fontSizes === "kindle" ? normalizeKindleFontSizes(css) : css;
}

type MarkupElement = Pick<Element, "localName" | "getAttribute" | "hasAttribute" | "setAttribute" | "removeAttribute">;

/**
 * Applies `change` to every element, in document order, and serialises the
 * result. `restart` undoes what `change` recorded: markup that streaming does
 * not support is only found half-way, and starts again on a DOM.
 */
function rewriteMarkup(markup: string, change: (element: MarkupElement) => void, restart: () => void): string {
  try {
    return rewriteXml(markup, { open: change }).xml;
  } catch {
    restart();
  }
  const document = parseXmlDocument(markup);
  for (const element of Array.from(document.querySelectorAll("*"))) change(element);
  return serializeXml(document.documentElement);
}

function rewriteResourceReferences(
  html: string,
  chapterHref: string,
  embeds: Map<string, number>,
  chapterPaths: Set<string>,
  internalLinks: InternalLinkReference[],
): { html: string; unresolved: number } {
  let unresolved = 0;
  const firstLink = internalLinks.length;
  // Declare the prefixes EPUB bodies commonly use (epub:type on footnotes and
  // page breaks, xlink:href on SVG); without them the XML parse fails.
  const wrapped = `<root xmlns="http://www.w3.org/1999/xhtml"${namespaceDeclarations(html, ["epub", "xlink"])}>${html}</root>`;
  const rewrite = (value: string) => {
    if (!value || /^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith("#")) return value;
    const resolved = resolveContentHref(chapterHref, value).toLowerCase();
    const embed = embeds.get(resolved);
    if (!embed) {
      unresolved += 1;
      return value;
    }
    return kindleEmbedHref(embed);
  };

  const rewriteElement = (element: MarkupElement) => {
    if (element.localName === "a") {
      const value = element.getAttribute("href") || "";
      if (!value || /^[a-z][a-z0-9+.-]*:/i.test(value)) return;
      const [targetPath, fragment = ""] = value.split("#", 2);
      const resolved = targetPath
        ? resolveContentHref(chapterHref, targetPath).toLowerCase()
        : normalizeContentPath(chapterHref).toLowerCase();
      if (!targetPath || chapterPaths.has(resolved)) {
        const placeholder = internalLinkPlaceholder(internalLinks.length + 1);
        internalLinks.push({
          placeholder,
          target: { chapterHref: resolved, fragment: normalizeLinkFragment(fragment) },
        });
        element.setAttribute("href", placeholder);
      } else {
        unresolved += 1;
        element.removeAttribute("href");
      }
    } else {
      for (const name of ["src", "href", "xlink:href", "poster"]) {
        const value = element.getAttribute(name);
        if (value) element.setAttribute(name, rewrite(value));
      }
    }
    const srcset = element.getAttribute("srcset");
    if (srcset !== null) {
      const candidates = srcset.split(",").map((candidate) => {
        const [value, descriptor] = candidate.trim().split(/\s+/, 2);
        return `${rewrite(value!)}${descriptor ? ` ${descriptor}` : ""}`;
      });
      element.setAttribute("srcset", candidates.join(", "));
    }
  };

  // The wrapper is serialized with its children so they inherit its namespace
  // declarations, then its tags are cut off.
  const serializedRoot = rewriteMarkup(wrapped, rewriteElement, () => {
    internalLinks.length = firstLink;
    unresolved = 0;
  });
  const innerStart = serializedRoot.indexOf(">") + 1;
  const innerEnd = serializedRoot.lastIndexOf("</root>");
  const rewrittenHtml = innerEnd >= innerStart && !serializedRoot.slice(0, innerStart).endsWith("/>")
    ? serializedRoot.slice(innerStart, innerEnd)
    : "";

  return {
    html: rewrittenHtml,
    unresolved,
  };
}

function buildChapterDocument(
  metadata: LyceumBookMetadata,
  chapter: LyceumTextualContent["chapters"][number],
  index: number,
  bodyHtmlOverride?: string,
): string {
  const language = normalizeLanguage(metadata.language);
  const id = buildChapterId(index);
  const sourceId = sanitizeXmlId(chapter.id || "", id);
  const title = chapterTitle(chapter, index, metadata.language);
  // The body is kept as the source wrote it: no heading is injected (the
  // chapter's own heading, if any, is what the reader sees), so placeholder
  // titles like "Capitulo 3" or "Pagina 12" never show up in the book.
  const bodyHtml = bodyHtmlOverride ?? normalizeHtmlEntitiesForXhtml(extractBodyHtml(chapter.xhtml));
  const isPageImage = isPreservedPageBody(bodyHtml);

  return `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"${namespaceDeclarations(bodyHtml)} lang="${escapeXml(language)}" xml:lang="${escapeXml(language)}">
<head>
<meta charset="utf-8" />
<title>${escapeXml(title)}</title>
<link rel="stylesheet" type="text/css" href="kindle:flow:0001?mime=text/css" />
</head>
<body>
<section id="${id}" data-lyceum-id="${escapeXml(sourceId)}" class="chapter${isPageImage ? " page" : ""}">
${bodyHtml}
</section>
</body>
</html>`;
}

const AID_ELEMENTS = new Set((
  "p,div,h1,h2,h3,h4,h5,h6,li,ul,ol,table,tr,td,th,section,article,aside,nav,header,footer,figure,figcaption,blockquote,span,a,em,strong,b,i,body"
).split(","));

function addAidAttributes(html: string, aidCounterRef: { value: number }): string {
  const firstAid = aidCounterRef.value;
  const aided = rewriteMarkup(html, (element) => {
    if (!AID_ELEMENTS.has(element.localName) || element.hasAttribute("aid")) return;
    element.setAttribute("aid", encodeAidBase32(aidCounterRef.value));
    aidCounterRef.value += 1;
  }, () => {
    aidCounterRef.value = firstAid;
  });
  return `<?xml version="1.0" encoding="utf-8"?>\n${aided}`;
}

interface BodySplit {
  skeleton: string;
  bodyInner: string;
  bodyInnerOffset: number;
  bodyAid: string;
}

function findBodyOpen(html: string): { start: number; end: number; aid: string } | null {
  const match = /<body\b[^>]*>/i.exec(html);
  if (!match || match.index === undefined) return null;
  const tag = match[0];
  const aidMatch = /\said\s*=\s*["']([^"']*)["']/i.exec(tag);
  return {
    start: match.index,
    end: match.index + tag.length,
    aid: aidMatch?.[1] || "0",
  };
}

function findLastBodyClose(html: string): number {
  return html.toLowerCase().lastIndexOf("</body>");
}

function splitSkeletonAndBody(html: string): BodySplit {
  const bodyOpen = findBodyOpen(html);
  const bodyClose = findLastBodyClose(html);

  if (!bodyOpen || bodyClose < bodyOpen.end) {
    return {
      skeleton: html,
      bodyInner: "",
      bodyInnerOffset: encodeUtf8(html).length,
      bodyAid: "0",
    };
  }

  const head = html.slice(0, bodyOpen.end);
  const inner = html.slice(bodyOpen.end, bodyClose);
  const tail = html.slice(bodyClose);

  return {
    skeleton: head + tail,
    bodyInner: inner,
    bodyInnerOffset: encodeUtf8(head).length,
    bodyAid: bodyOpen.aid,
  };
}

function safeUtf8ChunkEnd(input: Uint8Array, start: number, maxLength: number): number {
  let end = Math.min(start + maxLength, input.length);
  if (end >= input.length) return input.length;

  while (end > start && (input[end] & 0xc0) === 0x80) {
    end -= 1;
  }

  return end > start ? end : Math.min(start + maxLength, input.length);
}

/**
 * Where a piece of markup ends: right before a tag. A Kindle reads a fragment
 * on its own, so one cut inside a tag shows the rest of the tag as text
 * (`ockquote class="…">`) and can lock the device.
 */
function markupChunkEnd(input: Uint8Array, start: number, maxLength: number): number {
  const end = safeUtf8ChunkEnd(input, start, maxLength);
  if (end >= input.length || input[end] === TAG_OPEN) return end;
  const tag = input.subarray(start, end).lastIndexOf(TAG_OPEN);
  if (tag < 0) return end;
  if (tag > 0) return start + tag;
  // One tag longer than a whole piece, or one tag and a long text.
  const close = input.indexOf(TAG_CLOSE, start);
  return Math.max(close < 0 ? input.length : close + 1, end);
}

export function splitKf8Chunks(input: Uint8Array): Uint8Array[] {
  const chunks: Uint8Array[] = [];

  for (let offset = 0; offset < input.length;) {
    const end = markupChunkEnd(input, offset, KF8_CHUNK_SIZE);
    chunks.push(input.slice(offset, end));
    offset = end;
  }

  return chunks;
}

function internalTargetKey(chapterHref: string, fragment: string): string {
  return `${normalizeContentPath(chapterHref).toLowerCase()}#${normalizeLinkFragment(fragment)}`;
}

function collectInternalTargetsFromChunk(
  chapterHref: string,
  chunk: Uint8Array,
  sequenceNumber: number,
  targets: Map<string, KindlePosition>,
): void {
  const html = decodeUtf8(chunk);
  const tagPattern = /<([a-z][a-z0-9:-]*)(\s[^<>]*?)?>/gi;

  for (const match of html.matchAll(tagPattern)) {
    const attrs = match[2] || "";
    const idMatch = /\sid\s*=\s*(["'])(.*?)\1/i.exec(attrs);
    const nameMatch = /\sname\s*=\s*(["'])(.*?)\1/i.exec(attrs);
    const target = idMatch?.[2] || nameMatch?.[2];
    if (!target) continue;

    targets.set(internalTargetKey(chapterHref, target), {
      sequenceNumber,
      offset: encodeUtf8(html.slice(0, match.index || 0)).length,
    });
  }
}

function resolveInternalLinksInText(
  text: Uint8Array,
  internalLinks: InternalLinkReference[],
  targets: Map<string, KindlePosition>,
): { text: Uint8Array; unresolved: number } {
  if (internalLinks.length === 0) return { text, unresolved: 0 };

  let unresolved = 0;
  const replacements = new Map<string, string>();
  for (const link of internalLinks) {
    const exact = targets.get(internalTargetKey(link.target.chapterHref, link.target.fragment));
    const chapterStart = targets.get(internalTargetKey(link.target.chapterHref, ""));
    let position = exact || chapterStart;
    if (!position) {
      unresolved += 1;
      position = { sequenceNumber: 0, offset: 0 };
    }
    replacements.set(link.placeholder, kindlePosHref(position));
  }
  // One pass over the text (a split/join per link was quadratic). The
  // placeholders and the final hrefs have the same length, so offsets hold.
  const html = decodeUtf8(text).replace(/kindle:pos:fid:0000:off:[0-9A-V]{10}/g, (placeholder) => replacements.get(placeholder) ?? placeholder);
  return { text: encodeUtf8(html), unresolved };
}

/**
 * Records the raw text-stream byte offset of every id in a chapter body. The
 * body is stored right after its skeleton, so offsets do not depend on how the
 * body is later cut into fragments.
 */
function collectRawIdOffsets(chapterPath: string, bodyInner: string, bodyRawStart: number, rawTargets: Map<string, number>) {
  rawTargets.set(internalTargetKey(chapterPath, ""), bodyRawStart);
  const tagPattern = /<[a-z][a-z0-9:-]*(?:\s[^<>]*?)?\sid\s*=\s*(["'])(.*?)\1[^<>]*>/gi;
  let byteCursor = 0;
  let charCursor = 0;
  for (const match of bodyInner.matchAll(tagPattern)) {
    const index = match.index || 0;
    byteCursor += encodeUtf8(bodyInner.slice(charCursor, index)).length;
    charCursor = index;
    const key = internalTargetKey(chapterPath, match[2]);
    if (!rawTargets.has(key)) rawTargets.set(key, bodyRawStart + byteCursor);
  }
}

/**
 * Maps every page of `textual.pageMap` to a raw text-stream offset. A page whose
 * anchor did not survive (e.g. it was inside a removed heading) falls back to
 * the start of its chapter. Offsets are forced to be non-decreasing.
 */
function resolvePageOffsets(
  textual: LyceumTextualContent,
  rawTargets: Map<string, number>,
): { offsets: number[]; unresolved: number } {
  const pages = textual.pageMap?.pages || [];
  const offsets: number[] = [];
  let unresolved = 0;
  let previous = 0;
  for (const page of pages) {
    const chapterPath = normalizeContentPath(page.href).toLowerCase();
    let offset = page.anchorId ? rawTargets.get(internalTargetKey(chapterPath, page.anchorId)) : undefined;
    if (offset === undefined) {
      if (page.anchorId) unresolved += 1;
      offset = rawTargets.get(internalTargetKey(chapterPath, "")) ?? previous;
    }
    previous = Math.max(previous, offset);
    offsets.push(previous);
  }
  return { offsets, unresolved };
}

function buildKf8HtmlParts(metadata: LyceumBookMetadata, textual: LyceumTextualContent): {
  combinedHtml: Uint8Array;
  skeletons: SkeletonEntry[];
  fragments: FragmentEntry[];
  maxFragmentLength: number;
  unresolvedInternalLinkCount: number;
  pageOffsets: number[];
  unresolvedPageCount: number;
} {
  const skeletons: SkeletonEntry[] = [];
  const fragments: FragmentEntry[] = [];
  const parts: Uint8Array[] = [];
  let absoluteOffset = 0;
  let sequence = 0;
  const aidCounter = { value: 0 };
  const embeds = imageEmbedMap(buildImageResources(textual));
  const chapterPaths = new Set(textual.chapters.map((chapter) => normalizeContentPath(chapter.href).toLowerCase()));
  const internalLinks: InternalLinkReference[] = [];
  const internalTargets = new Map<string, KindlePosition>();
  // Raw text-stream byte offsets (skeleton + fragments as stored), used by APNX.
  const rawTargets = new Map<string, number>();
  let unresolvedInternalLinkCount = 0;
  let maxFragmentLength = 0;

  textual.chapters.forEach((chapter, index) => {
    const body = stripUnknownPrefixedAttributes(unwrapSvgImages(
      stripPdfTextLayer(normalizeHtmlEntitiesForXhtml(extractBodyHtml(chapter.xhtml))),
    ));
    const chapterPath = normalizeContentPath(chapter.href).toLowerCase();
    const rewritten = rewriteResourceReferences(body, chapter.href, embeds, chapterPaths, internalLinks);
    unresolvedInternalLinkCount += rewritten.unresolved;
    const aided = addAidAttributes(buildChapterDocument(metadata, chapter, index, rewritten.html), aidCounter);
    const split = splitSkeletonAndBody(aided);
    const skelBytes = encodeUtf8(split.skeleton);
    const fragBytes = encodeUtf8(split.bodyInner);
    const fragChunks = splitKf8Chunks(fragBytes);
    const skelStart = absoluteOffset;
    if (textual.pageMap?.pages.length) {
      collectRawIdOffsets(chapterPath, split.bodyInner, skelStart + skelBytes.length, rawTargets);
    }

    parts.push(skelBytes);
    absoluteOffset += skelBytes.length;

    let chunkOffset = 0;
    for (const chunk of fragChunks) {
      const chunkSequence = sequence;
      const insertPos = skelStart + split.bodyInnerOffset + chunkOffset;
      parts.push(chunk);
      absoluteOffset += chunk.length;
      maxFragmentLength = Math.max(maxFragmentLength, chunk.length);

      fragments.push({
        insertPos,
        selector: `P-//*[@aid='${split.bodyAid}']`,
        fileNumber: index,
        sequenceNumber: chunkSequence,
        startPos: chunkOffset,
        length: chunk.length,
      });
      if (chunkOffset === 0) {
        internalTargets.set(internalTargetKey(chapterPath, ""), {
          sequenceNumber: chunkSequence,
          offset: 0,
        });
      }
      collectInternalTargetsFromChunk(chapterPath, chunk, chunkSequence, internalTargets);

      chunkOffset += chunk.length;
      sequence += 1;
    }

    skeletons.push({
      label: `SKEL${String(index).padStart(10, "0")}`,
      startPos: skelStart,
      length: skelBytes.length,
      chunkCount: fragChunks.length,
    });
  });
  const resolvedText = resolveInternalLinksInText(concatBytes(parts), internalLinks, internalTargets);
  unresolvedInternalLinkCount += resolvedText.unresolved;
  const pages = resolvePageOffsets(textual, rawTargets);

  return {
    combinedHtml: resolvedText.text,
    skeletons,
    fragments,
    maxFragmentLength,
    unresolvedInternalLinkCount,
    pageOffsets: pages.offsets,
    unresolvedPageCount: pages.unresolved,
  };
}

function encodeAidBase32(value: number): string {
  if (value === 0) return "0";
  const chars = "0123456789ABCDEFGHIJKLMNOPQRSTUV";
  let output = "";
  let current = value >>> 0;

  while (current > 0) {
    output = chars[current & 0x1f] + output;
    current >>>= 5;
  }

  return output;
}

function encodeVwiInv(value: number): Uint8Array {
  const bytes: number[] = [];
  let current = value >>> 0;

  bytes.push(current & 0x7f);
  current >>>= 7;

  while (current > 0) {
    bytes.push(current & 0x7f);
    current >>>= 7;
  }

  bytes.reverse();
  bytes[bytes.length - 1] |= 0x80;
  return new Uint8Array(bytes);
}

function encodeBackwardVwi(value: number): Uint8Array {
  const bytes: number[] = [];
  let current = value >>> 0;

  bytes.push(current & 0x7f);
  current >>>= 7;

  while (current > 0) {
    bytes.push(current & 0x7f);
    current >>>= 7;
  }

  bytes[bytes.length - 1] |= 0x80;
  bytes.reverse();
  return new Uint8Array(bytes);
}

function encodeTrailingData(raw: Uint8Array): Uint8Array {
  let sizeByteLength = 1;

  for (;;) {
    const encodedSize = encodeBackwardVwi(raw.length + sizeByteLength);
    if (encodedSize.length === sizeByteLength) {
      return concatBytes([raw, encodedSize]);
    }
    sizeByteLength += 1;
  }
}

function encodeTbsValue(value: number, extra: Record<number, number | true>, flagSize: number): Uint8Array {
  let flags = 0;
  for (const bit of Object.keys(extra)) flags |= Number(bit);

  const parts = [encodeVwiInv(((value >>> 0) << flagSize) | flags)];
  for (const bit of [0b0010, 0b0001]) {
    const extraValue = extra[bit];
    if (typeof extraValue === "number") {
      parts.push(encodeVwiInv(extraValue >>> 0));
    }
  }
  const siblingCount = extra[0b0100];
  if (typeof siblingCount === "number") {
    parts.splice(extra[0b0010] ? 2 : 1, 0, new Uint8Array([Math.max(0, Math.min(255, siblingCount))]));
  }

  return concatBytes(parts);
}

function isPalmDocDirectByte(byte: number): boolean {
  return byte === 0 || (byte >= 0x09 && byte <= 0x7f);
}

const PALMDOC_HASH_SIZE = 1 << 13;
const PALMDOC_MAX_DISTANCE = 2047;
const PALMDOC_MAX_LENGTH = 10;
const PALMDOC_MAX_CANDIDATES = 32;
/** Newest position per three-byte hash, and the previous position with that hash. */
const palmDocHeads = new Int32Array(PALMDOC_HASH_SIZE);
const palmDocPrevious = new Int32Array(TEXT_RECORD_SIZE * 2);

/** PalmDoc LZ77 of one text record (at most two record sizes long). */
function compressPalmDocRecord(input: Uint8Array): Uint8Array {
  const length = input.length;
  const previous = length <= palmDocPrevious.length ? palmDocPrevious : new Int32Array(length);
  palmDocHeads.fill(-1);
  // Two bytes per input byte at worst, plus one for the length of a literal run.
  const output = new Uint8Array(length * 2 + 8);
  let written = 0;
  let matchDistance = 0;

  const hashAt = (offset: number) => (
    ((input[offset]! << 10) ^ (input[offset + 1]! << 5) ^ input[offset + 2]!) & (PALMDOC_HASH_SIZE - 1)
  );

  const remember = (offset: number) => {
    if (offset + 2 >= length) return;
    const hash = hashAt(offset);
    previous[offset] = palmDocHeads[hash]!;
    palmDocHeads[hash] = offset;
  };

  /** Length of the longest match (0 below three bytes); its distance goes to matchDistance. */
  const longestMatch = (offset: number) => {
    if (offset + 2 >= length) return 0;
    const limit = Math.min(PALMDOC_MAX_LENGTH, length - offset);
    let best = 2;
    let candidates = PALMDOC_MAX_CANDIDATES;
    for (let position = palmDocHeads[hashAt(offset)]!; position >= 0 && offset - position <= PALMDOC_MAX_DISTANCE; position = previous[position]!) {
      // Other sequences can share the hash; only real candidates count.
      if (input[position] !== input[offset] || input[position + 1] !== input[offset + 1] || input[position + 2] !== input[offset + 2]) continue;
      let matched = 3;
      while (matched < limit && input[position + matched] === input[offset + matched]) matched += 1;
      if (matched > best) {
        best = matched;
        matchDistance = offset - position;
        if (best === limit) break;
      }
      candidates -= 1;
      if (candidates === 0) break;
    }
    return best >= 3 ? best : 0;
  };

  for (let index = 0; index < input.length; index += 1) {
    const match = longestMatch(index);
    if (match > 0) {
      const pair = (matchDistance << 3) | (match - 3);
      output[written++] = 0x80 | ((pair >> 8) & 0x3f);
      output[written++] = pair & 0xff;
      for (let offset = 0; offset < match; offset += 1) remember(index + offset);
      index += match - 1;
      continue;
    }

    const byte = input[index];
    const next = input[index + 1];

    if (byte === 0x20 && next >= 0x40 && next <= 0x7f) {
      output[written++] = next ^ 0x80;
      remember(index);
      remember(index + 1);
      index += 1;
      continue;
    }

    if (isPalmDocDirectByte(byte)) {
      output[written++] = byte;
      remember(index);
      continue;
    }

    const literalStart = index;
    let literalLength = 0;
    while (literalStart + literalLength < input.length && literalLength < 8) {
      const current = input[literalStart + literalLength];
      const following = input[literalStart + literalLength + 1];
      if (current === 0x20 && following >= 0x40 && following <= 0x7f) break;
      if (isPalmDocDirectByte(current)) break;
      literalLength += 1;
    }

    if (literalLength === 0) {
      output[written++] = byte;
      continue;
    }

    output[written++] = literalLength;
    for (let offset = 0; offset < literalLength; offset += 1) {
      output[written++] = input[literalStart + offset];
      remember(literalStart + offset);
    }
    index += literalLength - 1;
  }

  return output.slice(0, written);
}

/**
 * Text records of exactly 4096 bytes: a Kindle finds the record of a place by
 * dividing, so a shorter one moves everything after it, and the ends of tags
 * (`ml>`) show up as text. A character cut in two is completed after the record.
 */
export function splitTextRecordPayloads(rawText: Uint8Array): TextRecordPayload[] {
  const records: TextRecordPayload[] = [];
  for (let offset = 0; offset < rawText.length; offset += TEXT_RECORD_SIZE) {
    const end = Math.min(offset + TEXT_RECORD_SIZE, rawText.length);
    let rest = end;
    while (rest < rawText.length && rest - end < 3 && (rawText[rest] & 0xc0) === 0x80) rest += 1;
    records.push({ raw: rawText.slice(offset, end), overlap: rawText.slice(end, rest) });
  }
  return records.length > 0 ? records : [{ raw: new Uint8Array(), overlap: new Uint8Array() }];
}

function buildTextRecordsKf8(
  payloads: TextRecordPayload[],
  tbsByRecord: Map<number, Uint8Array>,
  includeTbs: boolean,
): PdbRecord[] {
  return payloads.map((payload, index) => {
    const tbs = tbsByRecord.get(index + 1) || new Uint8Array();
    const trailing = includeTbs ? encodeTrailingData(tbs) : new Uint8Array();
    return {
      data: concatBytes([compressPalmDocRecord(payload.raw), payload.overlap, new Uint8Array([payload.overlap.length]), trailing]),
    };
  });
}

function fillTbsEntry(entry: NcxTbsEntry, startOffset: number, textRecordLength: number): FilledTbsEntry {
  const lengthOffset = startOffset + entry.length;
  let action: FilledTbsEntry["action"];
  if (startOffset < 0) {
    action = lengthOffset > textRecordLength ? "spans" : "ends";
  } else {
    action = lengthOffset > textRecordLength ? "starts" : "completes";
  }

  return {
    ...entry,
    action,
    startOffset,
    lengthOffset,
    textRecordLength,
  };
}

function populateTbsStrand(parent: FilledTbsEntry, entries: FilledTbsEntry[]): FilledTbsEntry[] {
  const strand = [parent];
  const childIndex = entries.findIndex((entry) => entry.parent === parent.index);

  if (childIndex >= 0) {
    const [child] = entries.splice(childIndex, 1);
    strand.push(...populateTbsStrand(child, entries));
    return strand;
  }

  let currentIndex = parent.index;
  for (let index = 0; index < entries.length;) {
    const entry = entries[index];
    if (entry.depth === parent.depth && entry.parent === parent.parent && entry.index === currentIndex + 1) {
      currentIndex += 1;
      entries.splice(index, 1);
      const siblingHasChildren = entries.some((candidate) => candidate.parent === entry.index);
      if (siblingHasChildren) {
        strand.push(...populateTbsStrand(entry, entries));
        break;
      }
      strand.push(entry);
      continue;
    }
    index += 1;
  }

  return strand;
}

function separateTbsStrands(entries: FilledTbsEntry[]): FilledTbsEntry[][][] {
  const remaining = entries.slice();
  const strands: FilledTbsEntry[][][] = [];

  while (remaining.length > 0) {
    const parent = remaining.shift()!;
    const strand = populateTbsStrand(parent, remaining);
    const layers: FilledTbsEntry[][] = [];

    for (const entry of strand) {
      const existing = layers.find((layer) => layer[0]?.depth === entry.depth);
      if (existing) existing.push(entry);
      else layers.push([entry]);
    }

    strands.push(layers);
  }

  return strands;
}

function collectTbsIndexingData(entries: NcxTbsEntry[], textRecordLengths: number[]): FilledTbsEntry[][][][] {
  const ordered = entries.slice().sort((a, b) => a.start - b.start || a.index - b.index);
  const records: FilledTbsEntry[][][][] = [];
  let recordStart = 0;

  for (const recordLength of textRecordLengths) {
    const recordEnd = recordStart + recordLength;
    const localEntries: FilledTbsEntry[] = [];

    for (const entry of ordered) {
      if (entry.start >= recordEnd) break;
      if (entry.start + entry.length <= recordStart) continue;
      localEntries.push(fillTbsEntry(entry, entry.start - recordStart, recordLength));
    }

    records.push(separateTbsStrands(localEntries));
    recordStart = recordEnd;
  }

  return records;
}

function encodeTbsStrandsAsSequences(strands: FilledTbsEntry[][][], tbsType: 8 | 5 = 8): [number, Record<number, number | true>][] {
  const sequences: [number, Record<number, number | true>][] = [];
  let lastIndex: number | null = null;
  let maxLengthOffset = 0;
  let firstEntry: FilledTbsEntry | null = null;

  for (const strand of strands) {
    for (const entries of strand) {
      for (const entry of entries) {
        if (!firstEntry) firstEntry = entry;
        maxLengthOffset = Math.max(maxLengthOffset, entry.lengthOffset);
      }
    }
  }

  for (const strand of strands) {
    const strandSequences: [number, Record<number, number | true>][] = [];

    for (const entries of strand) {
      const extra: Record<number, number | true> = {};
      const lastEntry = entries[entries.length - 1];
      const firstLayerEntry = entries[0];

      // Only "spans" carries the extra length flag; the "completes" variant
      // was disabled on purpose (it broke location counts on device).
      if (lastEntry.action === "spans") {
        extra[0b1] = 0;
      }

      if (firstLayerEntry === firstEntry) {
        extra[0b10] = tbsType;
      }

      if (entries.length > 1) {
        extra[0b100] = entries.length;
      }

      let indexValue = firstLayerEntry.index - (firstLayerEntry.parent || 0);
      if (sequences.length > 0 && strandSequences.length === 0 && lastIndex !== null) {
        indexValue = lastIndex - firstLayerEntry.index;
        if (indexValue < 0) {
          if (tbsType === 5) indexValue = -indexValue;
          else throw new Error("negative-tbs-strand-index");
        } else {
          extra[0b1000] = true;
        }
      }

      lastIndex = lastEntry.index;
      strandSequences.push([indexValue, extra]);
    }

    for (let index = 0; index < strandSequences.length - 1; index += 1) {
      if (0b1 in strandSequences[index][1] && 0b1 in strandSequences[index + 1][1]) {
        delete strandSequences[index][1][0b1];
      }
    }

    sequences.push(...strandSequences);
  }

  return sequences;
}

function tbsSequencesToBytes(sequences: [number, Record<number, number | true>][]): Uint8Array {
  const parts: Uint8Array[] = [];
  let flagSize = 3;

  for (const [value, extra] of sequences) {
    parts.push(encodeTbsValue(value, extra, flagSize));
    flagSize = 4;
  }

  return concatBytes(parts);
}

function calculateTbsRecords(indexingData: FilledTbsEntry[][][][], tbsType: 8 | 5 = 8): Map<number, Uint8Array> {
  const output = new Map<number, Uint8Array>();
  indexingData.forEach((strands, index) => {
    output.set(index + 1, tbsSequencesToBytes(encodeTbsStrandsAsSequences(strands, tbsType)));
  });
  return output;
}

function buildTbsForTextRecords(entries: NcxTbsEntry[], textRecordLengths: number[]): Map<number, Uint8Array> {
  if (entries.length === 0 || textRecordLengths.length === 0) return new Map();
  const indexingData = collectTbsIndexingData(entries, textRecordLengths);

  try {
    return calculateTbsRecords(indexingData, 8);
  } catch (error) {
    if (error instanceof Error && error.message === "negative-tbs-strand-index") {
      return calculateTbsRecords(indexingData, 5);
    }
    throw error;
  }
}

const FDST_FLOW_COUNT = 2;

function buildFdstRecord(htmlLength: number, totalLength: number): Uint8Array {
  const flowCount = FDST_FLOW_COUNT;
  const record = new Uint8Array(12 + flowCount * 8);
  const view = new DataView(record.buffer);

  writeAscii(record, 0, "FDST");
  view.setUint32(4, 12, false);
  view.setUint32(8, flowCount, false);

  // Flow 0: HTML.
  view.setUint32(12, 0, false);
  view.setUint32(16, htmlLength, false);

  // Flow 1: CSS. It can be zero-length but still exists.
  view.setUint32(20, htmlLength, false);
  view.setUint32(24, totalLength, false);

  return record;
}

/**
 * CNCX strings live in records of at most 64 KiB, and readers address a
 * string as recordIndex * 0x10000 + offsetInRecord, so a string must never
 * cross a record boundary.
 */
const CNCX_RECORD_LIMIT = 0x10000 - 0x400;

class CncxBuilder {
  private records: Uint8Array[][] = [[]];
  private recordLength = 0;
  private offsets = new Map<string, number>();

  add(value: string): number {
    const existing = this.offsets.get(value);
    if (existing !== undefined) return existing;

    const bytes = encodeUtf8(value);
    const chunk = concatBytes([encodeVwiInv(bytes.length), bytes]);
    if (this.recordLength > 0 && this.recordLength + chunk.length > CNCX_RECORD_LIMIT) {
      this.records.push([]);
      this.recordLength = 0;
    }
    const offset = (this.records.length - 1) * 0x10000 + this.recordLength;
    this.records[this.records.length - 1]!.push(chunk);
    this.recordLength += chunk.length;
    this.offsets.set(value, offset);
    return offset;
  }

  intoRecords(): Uint8Array[] {
    if (this.records.length === 1 && this.recordLength === 0) return [];
    return this.records.filter((chunks) => chunks.length).map((chunks) => padToFour(concatBytes(chunks)));
  }
}

/**
 * Index entries go into data records of at most 64 KiB (the IDXT offsets
 * are 16-bit); the primary record's geometry lists the last label and the
 * entry count of each.
 */
const INDX_RECORD_LIMIT = 0x10000 - 0x400;

function buildIndxDataRecords(entries: Uint8Array[], labels: Uint8Array[]): { records: Uint8Array[]; geometry: [Uint8Array, number][] } {
  const records: Uint8Array[] = [];
  const geometry: [Uint8Array, number][] = [];
  let start = 0;
  while (start < entries.length || records.length === 0) {
    let size = INDX_HEADER_LENGTH + 8;
    let end = start;
    while (end < entries.length && (end === start || size + entries[end]!.length + 2 <= INDX_RECORD_LIMIT)) {
      size += entries[end]!.length + 2;
      end += 1;
    }
    records.push(buildIndxDataRecord(entries.slice(start, end)));
    if (end > start) geometry.push([labels[end - 1]!, end - start]);
    if (end === start) break;
    start = end;
  }
  return { records, geometry };
}

function maskShifts(mask: number): number {
  switch (mask) {
    case 1: return 0;
    case 2: return 1;
    case 3: return 0;
    case 4: return 2;
    case 8: return 3;
    case 12: return 2;
    case 16: return 4;
    case 32: return 5;
    case 48: return 4;
    case 64: return 6;
    case 128: return 7;
    case 192: return 6;
    default: return 0;
  }
}

function buildTagx(tagDefs: [number, number, number][]): Uint8Array {
  const body: number[] = [];

  for (const [num, vpe, mask] of tagDefs) {
    body.push(num & 0xff, vpe & 0xff, mask & 0xff, 0);
  }

  body.push(0, 0, 0, END_TAG);

  const totalLength = 12 + body.length;
  const out = new Uint8Array(totalLength);
  const view = new DataView(out.buffer);

  writeAscii(out, 0, "TAGX");
  view.setUint32(4, totalLength, false);
  view.setUint32(8, 1, false);
  out.set(body, 12);

  return out;
}

function controlByteFor(tagDefs: TagMeta[], nvalsPerTag: number[]): number {
  let answer = 0;

  tagDefs.forEach((tag, index) => {
    const nentries = Math.floor(nvalsPerTag[index] / tag.valuesPerEntry);
    const shifts = maskShifts(tag.mask);
    answer |= tag.mask & (nentries << shifts);
  });

  return answer & 0xff;
}

function encodeIndxEntry(label: Uint8Array, tagDefs: TagMeta[], valuesByTag: number[][]): Uint8Array {
  const nvalsPerTag = valuesByTag.map((values) => values.length);
  const control = controlByteFor(tagDefs, nvalsPerTag);
  const parts: Uint8Array[] = [new Uint8Array([label.length]), label, new Uint8Array([control])];

  for (const values of valuesByTag) {
    for (const value of values) {
      parts.push(encodeVwiInv(value >>> 0));
    }
  }

  return concatBytes(parts);
}

function buildIndxDataRecord(entries: Uint8Array[]): Uint8Array {
  const header = new Uint8Array(INDX_HEADER_LENGTH);
  writeAscii(header, 0, "INDX");
  put32(header, 4, INDX_HEADER_LENGTH);
  put32(header, 12, 1);

  const entryParts: Uint8Array[] = [];
  const offsets: number[] = [];
  let currentLength = 0;

  for (const entry of entries) {
    offsets.push(INDX_HEADER_LENGTH + currentLength);
    entryParts.push(entry);
    currentLength += entry.length;
  }

  let entriesData = concatBytes(entryParts);
  while ((INDX_HEADER_LENGTH + entriesData.length) % 4 !== 0) {
    entriesData = concatBytes([entriesData, new Uint8Array([0])]);
  }

  const idxtOffset = INDX_HEADER_LENGTH + entriesData.length;
  put32(header, 20, idxtOffset);
  put32(header, 24, entries.length);
  header.fill(0xff, 28, 36);

  const idxt = new Uint8Array(4 + offsets.length * 2 + ((4 - ((4 + offsets.length * 2) % 4)) % 4));
  const idxtView = new DataView(idxt.buffer);
  writeAscii(idxt, 0, "IDXT");
  offsets.forEach((offset, index) => {
    idxtView.setUint16(4 + index * 2, offset, false);
  });

  return concatBytes([header, entriesData, idxt]);
}

function buildIndxPrimary(
  tagx: Uint8Array,
  numDataRecords: number,
  numEntries: number,
  numCncx: number,
  geometry: [Uint8Array, number][],
): Uint8Array {
  const header = new Uint8Array(INDX_HEADER_LENGTH);
  writeAscii(header, 0, "INDX");
  put32(header, 4, INDX_HEADER_LENGTH);
  put32(header, 16, 2);
  put32(header, 24, numDataRecords);
  put32(header, 28, 65001);
  put32(header, 32, NULL_INDEX);
  put32(header, 36, numEntries);
  put32(header, 52, numCncx);
  put32(header, 180, INDX_HEADER_LENGTH);

  let tagxBlock = tagx;
  while (tagxBlock.length % 4 !== 0) tagxBlock = concatBytes([tagxBlock, new Uint8Array([0])]);

  const geomParts: Uint8Array[] = [];
  const geomOffsets: number[] = [];
  const geomBase = INDX_HEADER_LENGTH + tagxBlock.length;
  let geomLength = 0;

  for (const [label, count] of geometry) {
    geomOffsets.push(geomBase + geomLength);
    const geom = new Uint8Array(1 + label.length + 2);
    const geomView = new DataView(geom.buffer);
    geom[0] = label.length;
    geom.set(label, 1);
    geomView.setUint16(1 + label.length, count, false);
    geomParts.push(geom);
    geomLength += geom.length;
  }

  let geomBlock = concatBytes(geomParts);
  while (geomBlock.length % 4 !== 0) geomBlock = concatBytes([geomBlock, new Uint8Array([0])]);

  const idxtOffset = geomBase + geomBlock.length;
  put32(header, 20, idxtOffset);

  const idxt = new Uint8Array(4 + geomOffsets.length * 2 + ((4 - ((4 + geomOffsets.length * 2) % 4)) % 4));
  const idxtView = new DataView(idxt.buffer);
  writeAscii(idxt, 0, "IDXT");
  geomOffsets.forEach((offset, index) => {
    idxtView.setUint16(4 + index * 2, offset, false);
  });

  return concatBytes([header, tagxBlock, geomBlock, idxt]);
}

function minimalIndx(): Uint8Array[] {
  const tagx = buildTagx([[1, 1, 1]]);
  const data = buildIndxDataRecord([]);
  const primary = buildIndxPrimary(tagx, 1, 0, 0, []);
  return [primary, data];
}

function buildSkeletonIndx(skeletons: SkeletonEntry[]): Uint8Array[] {
  if (skeletons.length === 0) return minimalIndx();

  const tagDefs: TagMeta[] = [
    { number: 1, valuesPerEntry: 1, mask: 3 },
    { number: 6, valuesPerEntry: 2, mask: 12 },
  ];
  const tagx = buildTagx([[1, 1, 3], [6, 2, 12]]);

  const entries = skeletons.map((skeleton) => encodeIndxEntry(
    encodeUtf8(skeleton.label),
    tagDefs,
    [
      [skeleton.chunkCount, skeleton.chunkCount],
      [skeleton.startPos, skeleton.length, skeleton.startPos, skeleton.length],
    ],
  ));

  const { records, geometry } = buildIndxDataRecords(entries, skeletons.map((skeleton) => encodeUtf8(skeleton.label)));
  const primary = buildIndxPrimary(tagx, records.length, skeletons.length, 0, geometry);

  return [primary, ...records];
}

function buildFragmentIndxWithCncx(fragments: FragmentEntry[]): { indx: Uint8Array[]; cncx: Uint8Array[] } {
  if (fragments.length === 0) return { indx: minimalIndx(), cncx: [] };

  const tagDefs: TagMeta[] = [
    { number: 2, valuesPerEntry: 1, mask: 1 },
    { number: 3, valuesPerEntry: 1, mask: 2 },
    { number: 4, valuesPerEntry: 1, mask: 4 },
    { number: 6, valuesPerEntry: 2, mask: 8 },
  ];
  const tagx = buildTagx([[2, 1, 1], [3, 1, 2], [4, 1, 4], [6, 2, 8]]);

  const cncx = new CncxBuilder();
  const entries = fragments.map((fragment) => {
    const cncxOffset = cncx.add(fragment.selector);
    const label = encodeUtf8(String(fragment.insertPos).padStart(10, "0"));

    return encodeIndxEntry(label, tagDefs, [
      [cncxOffset],
      [fragment.fileNumber],
      [fragment.sequenceNumber],
      [fragment.startPos, fragment.length],
    ]);
  });

  const labels = fragments.map((fragment) => encodeUtf8(String(fragment.insertPos).padStart(10, "0")));
  const { records, geometry } = buildIndxDataRecords(entries, labels);
  const cncxRecords = cncx.intoRecords();
  const primary = buildIndxPrimary(tagx, records.length, fragments.length, cncxRecords.length, geometry);

  return { indx: [primary, ...records], cncx: cncxRecords };
}

function resolveTocChapterIndex(itemHref: string, textual: LyceumTextualContent, fallbackIndex: number): number {
  const [hrefWithoutFragment] = itemHref.split("#");
  const normalized = normalizeContentPath(hrefWithoutFragment).toLowerCase();
  const exactIndex = textual.chapters.findIndex((chapter) => normalizeContentPath(chapter.href).toLowerCase() === normalized);
  if (exactIndex >= 0) return exactIndex;
  return Math.max(0, Math.min(fallbackIndex, textual.chapters.length - 1));
}

function buildNcxTreeEntries(
  metadata: LyceumBookMetadata,
  textual: LyceumTextualContent,
  skeletons: SkeletonEntry[],
  fragments: FragmentEntry[],
  textLength: number,
): NcxIndexEntry[] {
  const firstFragmentByChapter = new Map<number, FragmentEntry>();
  for (const fragment of fragments) {
    const current = firstFragmentByChapter.get(fragment.fileNumber);
    if (!current || fragment.sequenceNumber < current.sequenceNumber) {
      firstFragmentByChapter.set(fragment.fileNumber, fragment);
    }
  }

  const rawEntries = (textual.toc.length > 0
    ? textual.toc.map((item, fallbackIndex) => {
      const chapterIndex = resolveTocChapterIndex(item.href, textual, fallbackIndex);
      const chapter = textual.chapters[chapterIndex];
      return {
        originalId: `toc-${fallbackIndex}`,
        title: isPlaceholderTitle(item.title) && chapter ? chapterTitle(chapter, chapterIndex, metadata.language) : item.title,
        chapterIndex,
        depth: Math.max(0, Math.floor((item.level || 1) - 1)),
      };
    })
    : textual.chapters.map((chapter, index) => ({
      originalId: `chapter-${index}`,
      title: chapterTitle(chapter, index, metadata.language),
      chapterIndex: index,
      depth: 0,
    })));

  const safeRawEntries = rawEntries.length > 0
    ? rawEntries
    : [{ originalId: "book", title: metadata.title || "Untitled", chapterIndex: 0, depth: 0 }];

  const stack: { depth: number; originalId: string }[] = [];
  const childrenById = new Map<string, string[]>();
  const parentById = new Map<string, string>();

  safeRawEntries.forEach((entry) => {
    while (stack.length > 0 && stack[stack.length - 1].depth >= entry.depth) stack.pop();
    const parent = stack[stack.length - 1];
    if (parent) {
      parentById.set(entry.originalId, parent.originalId);
      const children = childrenById.get(parent.originalId) || [];
      children.push(entry.originalId);
      childrenById.set(parent.originalId, children);
    }
    stack.push({ depth: entry.depth, originalId: entry.originalId });
  });

  const entries = safeRawEntries
    .map((entry, playOrder) => {
      const skeleton = skeletons[Math.max(0, Math.min(entry.chapterIndex, skeletons.length - 1))];
      const fragment = firstFragmentByChapter.get(entry.chapterIndex);
      const offset = fragment?.insertPos ?? skeleton?.startPos ?? 0;
      return {
        ...entry,
        playOrder,
        offset,
        posFid: (fragment ? [fragment.sequenceNumber, 0] : [0, 0]) as [number, number],
      };
    })
    .sort((a, b) => a.depth - b.depth || a.offset - b.offset || a.playOrder - b.playOrder)
    .map((entry, index) => ({ ...entry, index }));

  const indexById = new Map(entries.map((entry) => [entry.originalId, entry.index]));
  const largestIndex = Math.max(0, ...entries.map((entry) => entry.index));
  const labelWidth = Math.max(2, largestIndex.toString(16).length);
  const cncx = new CncxBuilder();

  return entries.map((entry): NcxIndexEntry => {
    const childIndexes = (childrenById.get(entry.originalId) || [])
      .map((childId) => indexById.get(childId))
      .filter((index): index is number => typeof index === "number")
      .sort((a, b) => a - b);
    const parentIndex = parentById.has(entry.originalId) ? indexById.get(parentById.get(entry.originalId)!) : undefined;
    const nextStart = entries
      .filter((candidate) => candidate.depth <= entry.depth && candidate.offset > entry.offset)
      .map((candidate) => candidate.offset)
      .sort((a, b) => a - b)[0] ?? textLength;
    const title = entry.title || metadata.title || "Untitled";

    return {
      index: entry.index,
      start: entry.offset,
      length: Math.max(0, nextStart - entry.offset),
      depth: entry.depth,
      label: title,
      title,
      labelBytes: encodeUtf8(entry.index.toString(16).toUpperCase().padStart(labelWidth, "0")),
      labelOffset: cncx.add(title),
      posFid: entry.posFid,
      parent: parentIndex,
      firstChild: childIndexes[0],
      lastChild: childIndexes[childIndexes.length - 1],
    };
  });
}

function buildNcxIndx(
  metadata: LyceumBookMetadata,
  textual: LyceumTextualContent,
  skeletons: SkeletonEntry[],
  fragments: FragmentEntry[],
  textLength: number,
): { indx: Uint8Array[]; cncx: Uint8Array[]; tbsEntries: NcxTbsEntry[] } {
  const tagDefs: TagMeta[] = [
    { number: 1, valuesPerEntry: 1, mask: 0x01 },
    { number: 2, valuesPerEntry: 1, mask: 0x02 },
    { number: 3, valuesPerEntry: 1, mask: 0x04 },
    { number: 4, valuesPerEntry: 1, mask: 0x08 },
    { number: 21, valuesPerEntry: 1, mask: 0x10 },
    { number: 22, valuesPerEntry: 1, mask: 0x20 },
    { number: 23, valuesPerEntry: 1, mask: 0x40 },
    { number: 6, valuesPerEntry: 2, mask: 0x80 },
  ];
  const tagx = buildTagx([[1, 1, 0x01], [2, 1, 0x02], [3, 1, 0x04], [4, 1, 0x08], [21, 1, 0x10], [22, 1, 0x20], [23, 1, 0x40], [6, 2, 0x80]]);
  const resolvedEntries = buildNcxTreeEntries(metadata, textual, skeletons, fragments, textLength);
  const entries = resolvedEntries.map((entry) => encodeIndxEntry(entry.labelBytes, tagDefs, [
    [entry.start],
    [entry.length],
    [entry.labelOffset],
    [entry.depth],
    typeof entry.parent === "number" ? [entry.parent] : [],
    typeof entry.firstChild === "number" ? [entry.firstChild] : [],
    typeof entry.lastChild === "number" ? [entry.lastChild] : [],
    entry.posFid,
  ]));

  const { records, geometry } = buildIndxDataRecords(entries, resolvedEntries.map((entry) => entry.labelBytes));
  // Same strings in the same order as buildNcxTreeEntries, so the same offsets.
  const cncxRecords = new CncxBuilder();
  for (const entry of resolvedEntries) cncxRecords.add(entry.title);
  const cncxRecordBytes = cncxRecords.intoRecords();
  const primary = buildIndxPrimary(tagx, records.length, entries.length, cncxRecordBytes.length, geometry);
  const tbsEntries = resolvedEntries.map((entry) => ({
    index: entry.index,
    start: entry.start,
    length: entry.length,
    depth: entry.depth,
    label: entry.label,
    parent: entry.parent,
    firstChild: entry.firstChild,
    lastChild: entry.lastChild,
  }));

  return { indx: [primary, ...records], cncx: cncxRecordBytes, tbsEntries };
}

function buildDatpRecord(): Uint8Array {
  return new Uint8Array([
    0x44, 0x41, 0x54, 0x50,
    0x00, 0x00, 0x00, 0x0d,
    0x01, 0x04, 0x00, 0x04,
    0x02, 0x00, 0x00, 0x06,
    0x19, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x01,
    0x6d, 0x02, 0x46, 0x02,
    0x66, 0x00, 0x00, 0x00,
  ]);
}

function buildFlisRecord(): Uint8Array {
  return new Uint8Array([
    0x46, 0x4c, 0x49, 0x53,
    0x00, 0x00, 0x00, 0x08,
    0x00, 0x41, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,
    0xff, 0xff, 0xff, 0xff,
    0x00, 0x01, 0x00, 0x03,
    0x00, 0x00, 0x00, 0x03,
    0x00, 0x00, 0x00, 0x01,
    0xff, 0xff, 0xff, 0xff,
  ]);
}

function buildFcisRecord(rawTextLength: number): Uint8Array {
  const record = new Uint8Array(52);
  const view = new DataView(record.buffer);

  writeAscii(record, 0, "FCIS");
  view.setUint32(4, 20, false);
  view.setUint32(8, 16, false);
  view.setUint32(12, 2, false);
  view.setUint32(16, 0, false);
  view.setUint32(20, rawTextLength, false);
  view.setUint32(24, 0, false);
  view.setUint32(28, 40, false);
  view.setUint32(32, 0, false);
  view.setUint32(36, 40, false);
  view.setUint32(40, 8, false);
  view.setUint32(44, 0x00010001, false);
  view.setUint32(48, 0, false);

  return record;
}

function buildEofRecord(): Uint8Array {
  return new Uint8Array([0xe9, 0x8e, 0x0d, 0x0a]);
}

interface BookLayout {
  writingMode?: "horizontal-lr" | "horizontal-rl" | "vertical-rl" | "vertical-lr";
  pageProgression?: "ltr" | "rtl";
  embeddedFonts?: boolean;
}

const RTL_LANGUAGES = new Set(["ar", "he", "iw", "fa", "ur", "yi", "ps", "sd", "ug", "dv", "ckb"]);

/**
 * Writing mode and page progression for EXTH 525/527: vertical text from
 * the book's CSS (writing-mode on html/body), right-to-left from the
 * package's page-progression-direction or the language.
 */
function bookLayout(metadata: LyceumBookMetadata, textual: LyceumTextualContent, embeddedFonts: boolean): BookLayout {
  const css = (textual.resources || [])
    .filter((resource) => resource.mediaType.toLowerCase() === "text/css")
    .map((resource) => {
      const data = resourceBytes(resource);
      return data ? decodeUtf8(data) : "";
    })
    .join("\n");
  const firstChapter = textual.chapters[0]?.xhtml.slice(0, 4000) ?? "";
  const vertical = /(?:^|[}\s,])(?:html|body|:root)\b[^{]*\{[^}]*writing-mode\s*:\s*(vertical-(?:rl|lr))/i.exec(css)?.[1]
    ?? /<(?:html|body)\b[^>]*style\s*=\s*["'][^"']*writing-mode\s*:\s*(vertical-(?:rl|lr))/i.exec(firstChapter)?.[1];
  const language = (metadata.language || "").toLowerCase().split(/[-_]/)[0] ?? "";
  const pageProgression = metadata.pageProgressionDirection
    ?? (vertical === "vertical-rl" || RTL_LANGUAGES.has(language) ? "rtl" : undefined);
  const writingMode = vertical
    ? (vertical.toLowerCase() as BookLayout["writingMode"])
    : pageProgression === "rtl" ? "horizontal-rl" : undefined;
  return { writingMode, pageProgression, embeddedFonts };
}

function buildExthRecord(type: number, payload: Uint8Array): Uint8Array {
  const record = new Uint8Array(8 + payload.length);
  const view = new DataView(record.buffer);

  view.setUint32(0, type, false);
  view.setUint32(4, record.length, false);
  record.set(payload, 8);

  return record;
}

function buildExth(
  metadata: LyceumBookMetadata,
  options: {
    coverImageOffset?: number | null;
    thumbnailImageOffset?: number | null;
    kf8Boundary?: number;
    resourceCount?: number;
    layout?: BookLayout;
  } = {},
): Uint8Array {
  const records: Uint8Array[] = [];

  const pushString = (type: number, value?: string | string[] | number) => {
    const normalized = metadataString(value);
    if (!normalized) return;
    records.push(buildExthRecord(type, encodeUtf8(normalized)));
  };

  const pushUInt32 = (type: number, value: number) => {
    records.push(buildExthRecord(type, writeUInt32BE(value)));
  };

  const stableIdentifier = generateStableIdentifier(bookIdentifierSeed(metadata));
  const identifier = metadata.identifier || metadata.isbn || stableIdentifier;
  const asin = metadata.asin || stableIdentifier;

  // EXTH record types follow the MOBI/KF8 spec as written by kindlegen and
  // other common KF8 writers. Wrong types are not harmless: 115 marks a book as a sample, 503
  // and 524 must be strings (title, language) or the Kindle cannot open it.
  for (const author of splitAuthors(metadata.author)) pushString(100, author); // creator
  pushString(101, metadata.publisher);
  pushString(103, metadata.description);
  if (metadata.isbn) pushString(104, metadata.isbn);
  for (const subject of metadataSubjects(metadata.subject)) pushString(105, subject);
  pushString(106, metadata.publishDate);
  pushString(108, metadata.contributor || "Lyceum");
  pushString(109, metadata.rights);
  pushString(112, `lyceum:${identifier}`); // source
  pushString(113, asin || identifier); // ASIN (paired with the APNX sidecar)
  pushUInt32(125, options.resourceCount ?? 0); // KF8 count of resources (fonts, images)
  if (typeof options.coverImageOffset === "number" && options.coverImageOffset >= 0) {
    pushUInt32(201, options.coverImageOffset);
    pushString(129, `kindle:embed:${encodeBase32(options.coverImageOffset + 1, 4)}`); // KF8 cover URI
  }
  if (typeof options.thumbnailImageOffset === "number" && options.thumbnailImageOffset >= 0) {
    pushUInt32(202, options.thumbnailImageOffset);
  }
  // Creator software/version as kindlegen 2.9 reports it; some firmwares
  // gate KF8 features on these.
  pushUInt32(204, 201);
  pushUInt32(205, 2);
  pushUInt32(206, 9);
  pushUInt32(207, 0);
  pushString(501, "EBOK"); // cdeType
  pushString(503, metadata.title || "Untitled"); // updated title
  pushString(524, primaryLanguage(metadata.language)); // language
  pushString(535, "0730-890adc2"); // kindlegen build-rev
  if (options.layout?.writingMode) pushString(525, options.layout.writingMode); // primary writing mode
  if (options.layout?.pageProgression) pushString(527, options.layout.pageProgression); // page progression direction
  if (options.layout?.embeddedFonts) pushString(528, "true"); // use the book's embedded fonts
  if (typeof options.kf8Boundary === "number" && options.kf8Boundary > 0) {
    pushUInt32(121, options.kf8Boundary); // only for joint MOBI/KF8 files
  }

  const recordsPayload = concatBytes(records);
  const header = new Uint8Array(12);
  const view = new DataView(header.buffer);

  writeAscii(header, 0, "EXTH");
  view.setUint32(4, header.length + recordsPayload.length, false);
  view.setUint32(8, records.length, false);

  return padToFour(concatBytes([header, recordsPayload]));
}

function buildRecordZero(args: {
  metadata: LyceumBookMetadata;
  rawTextLength: number;
  textRecordCount: number;
  extraDataFlags: number;
  firstNonTextRecord: number;
  firstResourceRecord: number;
  fdstRecord: number;
  coverImageOffset: number | null;
  thumbnailImageOffset: number | null;
  fcisRecord: number;
  flisRecord: number;
  srcsRecord: number | null;
  ncxIndexRecord: number;
  fragmentIndexRecord: number;
  skeletonIndexRecord: number;
  datpRecord: number;
  resourceCount?: number;
  layout?: BookLayout;
}): Uint8Array {
  const title = args.metadata.title || "Untitled";
  const fullName = encodeUtf8(title);
  const exth = buildExth(args.metadata, {
    coverImageOffset: args.coverImageOffset,
    thumbnailImageOffset: args.thumbnailImageOffset,
    resourceCount: args.resourceCount,
    layout: args.layout,
  });
  const fullNameOffset = PALMDOC_HEADER_LENGTH + MOBI_HEADER_LENGTH + exth.length;
  const recordLength = fullNameOffset + fullName.length + 2;
  const record = padToFour(new Uint8Array(recordLength));
  const view = new DataView(record.buffer, record.byteOffset, record.byteLength);

  // PalmDOC header.
  view.setUint16(0, PALMDOC_COMPRESSION, false);
  view.setUint16(2, 0, false);
  view.setUint32(4, args.rawTextLength, false);          // length without KF8 trailing bytes
  view.setUint16(8, args.textRecordCount, false);
  view.setUint16(10, TEXT_RECORD_SIZE, false);
  view.setUint32(12, 0, false);

  // MOBI header.
  writeAscii(record, MOBI_HEADER_OFFSET, "MOBI");
  view.setUint32(MOBI_HEADER_OFFSET + 4, MOBI_HEADER_LENGTH, false);
  view.setUint32(MOBI_HEADER_OFFSET + 8, 2, false);      // book
  view.setUint32(MOBI_HEADER_OFFSET + 12, 65001, false); // UTF-8
  view.setUint32(MOBI_HEADER_OFFSET + 16, deterministicId(`${title}:${args.metadata.author || ""}:kf8`), false);
  view.setUint32(MOBI_HEADER_OFFSET + 20, 8, false);     // version 8 = KF8/AZW3

  // Orthographic/inflection/secondary indices and reserved words. These MUST
  // be NULL_INDEX: an orthographic index of 0 points at record 0 and makes the
  // Kindle open the book as a dictionary ("Application Error"). For KF8 the
  // orth index may only be NULL or equal to the fragment (section) index.
  for (const offset of [24, 28, 32, 36, 40, 44, 48, 52, 56, 60]) {
    view.setUint32(MOBI_HEADER_OFFSET + offset, NULL_INDEX, false);
  }

  view.setUint32(MOBI_HEADER_OFFSET + 64, args.firstNonTextRecord, false);
  view.setUint32(MOBI_HEADER_OFFSET + 68, fullNameOffset, false);
  view.setUint32(MOBI_HEADER_OFFSET + 72, fullName.length, false);
  view.setUint32(MOBI_HEADER_OFFSET + 76, localeCode(args.metadata.language), false);
  view.setUint32(MOBI_HEADER_OFFSET + 80, 0, false);
  view.setUint32(MOBI_HEADER_OFFSET + 84, 0, false);
  view.setUint32(MOBI_HEADER_OFFSET + 88, 8, false);
  view.setUint32(MOBI_HEADER_OFFSET + 92, args.firstResourceRecord, false);

  view.setUint32(MOBI_HEADER_OFFSET + 96, 0, false);
  view.setUint32(MOBI_HEADER_OFFSET + 100, 0, false);
  view.setUint32(MOBI_HEADER_OFFSET + 104, 0, false);
  view.setUint32(MOBI_HEADER_OFFSET + 108, 0, false);

  view.setUint32(MOBI_HEADER_OFFSET + 112, MOBI_EXTH_FLAGS | 0x10, false); // EXTH present (0x40), KF8 flag 0x10 as kindlegen writes it.

  view.setUint32(MOBI_HEADER_OFFSET + 148, NULL_INDEX, false);
  // DRM: offset NULL, count/size/flags 0 (no DRM).
  view.setUint32(MOBI_HEADER_OFFSET + 152, NULL_INDEX, false);
  view.setUint32(MOBI_HEADER_OFFSET + 156, 0, false);
  view.setUint32(MOBI_HEADER_OFFSET + 160, 0, false);
  view.setUint32(MOBI_HEADER_OFFSET + 164, 0, false);

  // FDST: the count must match the flows in the FDST record (HTML + CSS).
  view.setUint32(MOBI_HEADER_OFFSET + 176, args.fdstRecord, false);
  view.setUint32(MOBI_HEADER_OFFSET + 180, FDST_FLOW_COUNT, false);

  view.setUint32(MOBI_HEADER_OFFSET + 184, args.fcisRecord, false);
  view.setUint32(MOBI_HEADER_OFFSET + 188, 1, false);
  view.setUint32(MOBI_HEADER_OFFSET + 192, args.flisRecord, false);
  view.setUint32(MOBI_HEADER_OFFSET + 196, 1, false);

  view.setUint32(MOBI_HEADER_OFFSET + 208, args.srcsRecord ?? NULL_INDEX, false);
  view.setUint32(MOBI_HEADER_OFFSET + 212, args.srcsRecord === null ? 0 : 1, false);
  view.setUint32(MOBI_HEADER_OFFSET + 200, 0, false);
  view.setUint32(MOBI_HEADER_OFFSET + 204, 0, false);
  view.setUint32(MOBI_HEADER_OFFSET + 216, NULL_INDEX, false);
  view.setUint32(MOBI_HEADER_OFFSET + 220, NULL_INDEX, false);

  view.setUint32(MOBI_HEADER_OFFSET + 224, args.extraDataFlags, false);

  view.setUint32(MOBI_HEADER_OFFSET + 228, args.ncxIndexRecord, false);
  view.setUint32(MOBI_HEADER_OFFSET + 232, args.fragmentIndexRecord, false);
  view.setUint32(MOBI_HEADER_OFFSET + 236, args.skeletonIndexRecord, false);
  view.setUint32(MOBI_HEADER_OFFSET + 240, NULL_INDEX, false); // DATP index unused (common writers leave it NULL)
  view.setUint32(MOBI_HEADER_OFFSET + 244, NULL_INDEX, false); // guide index
  view.setUint32(MOBI_HEADER_OFFSET + 248, NULL_INDEX, false);
  view.setUint32(MOBI_HEADER_OFFSET + 252, 0, false);
  view.setUint32(MOBI_HEADER_OFFSET + 256, NULL_INDEX, false);
  view.setUint32(MOBI_HEADER_OFFSET + 260, 0, false);

  record.set(exth, PALMDOC_HEADER_LENGTH + MOBI_HEADER_LENGTH);
  record.set(fullName, fullNameOffset);

  return record;
}

async function buildEmbeddedSourceEpub(metadata: LyceumBookMetadata, textual: LyceumTextualContent): Promise<Uint8Array> {
  const identifier = metadata.identifier || `urn:lyceum:${deterministicId(metadata.title || "untitled").toString(16)}`;
  const language = normalizeLanguage(metadata.language);
  const modified = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");

  const chapterFiles = textual.chapters.map((chapter, index) => {
    const id = buildChapterId(index);
    const title = chapterTitle(chapter, index, metadata.language);
    const bodyHtml = normalizeHtmlEntitiesForXhtml(extractBodyHtml(chapter.xhtml));
    const content = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" lang="${escapeXml(language)}" xml:lang="${escapeXml(language)}">
<head>
<meta charset="utf-8" />
<title>${escapeXml(title)}</title>
<link rel="stylesheet" type="text/css" href="../styles/book.css" />
</head>
<body>
<section id="${id}" class="chapter">
<h1>${escapeXml(title)}</h1>
${bodyHtml}
</section>
</body>
</html>`;

    return { path: `OEBPS/text/${id}.xhtml`, data: encodeUtf8(content) };
  });

  const navItems = (textual.toc.length > 0 ? textual.toc : textual.chapters).map((item: { title: string }, index: number) => {
    const id = buildChapterId(index);
    const chapter = textual.chapters[index];
    const title = isPlaceholderTitle(item.title) && chapter ? chapterTitle(chapter, index) : item.title || `Capitulo ${index + 1}`;
    return `<li><a href="text/${id}.xhtml">${escapeXml(title)}</a></li>`;
  }).join("\n");

  const manifestItems = chapterFiles.map((_, index) => {
    const id = buildChapterId(index);
    return `<item id="${id}" href="text/${id}.xhtml" media-type="application/xhtml+xml" />`;
  }).join("\n");

  const spineItems = chapterFiles.map((_, index) => {
    const id = buildChapterId(index);
    return `<itemref idref="${id}" />`;
  }).join("\n");

  const files: Array<{ path: string; data: string | Uint8Array; store?: boolean }> = [
    { path: "mimetype", data: "application/epub+zip", store: true },
    { path: "META-INF/container.xml", data: `<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles>
<rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
</rootfiles>
</container>` },
    { path: "OEBPS/content.opf", data: `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="bookid">${escapeXml(identifier)}</dc:identifier>
<dc:title>${escapeXml(metadata.title || "Untitled")}</dc:title>
<dc:language>${escapeXml(language)}</dc:language>
${metadata.author ? `<dc:creator>${escapeXml(metadata.author)}</dc:creator>` : ""}
${metadata.publisher ? `<dc:publisher>${escapeXml(metadata.publisher)}</dc:publisher>` : ""}
${metadata.description ? `<dc:description>${escapeXml(metadata.description)}</dc:description>` : ""}
<meta property="dcterms:modified">${escapeXml(modified)}</meta>
<meta name="generator" content="Lyceum AZW3 Writer" />
</metadata>
<manifest>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav" />
<item id="css" href="styles/book.css" media-type="text/css" />
${manifestItems}
</manifest>
<spine>
${spineItems}
</spine>
</package>` },
    { path: "OEBPS/nav.xhtml", data: `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${escapeXml(language)}" xml:lang="${escapeXml(language)}">
<head><meta charset="utf-8" /><title>Sumário</title></head>
<body>
<nav epub:type="toc" id="toc"><h1>Sumário</h1><ol>${navItems}</ol></nav>
</body>
</html>` },
    { path: "OEBPS/styles/book.css", data: renderDefaultCss() },
    ...chapterFiles,
  ];

  const zip = new JSZip();
  for (const file of files) {
    zip.file(file.path, file.data, file.store ? { compression: "STORE" } : undefined);
  }

  const generated = await zip.generateAsync({
    type: "uint8array",
    mimeType: "application/epub+zip",
    compression: "DEFLATE",
  });
  return Uint8Array.from(generated);
}

function countFlowWords(html: Uint8Array) {
  const text = new TextDecoder().decode(html)
    .replace(/<head\b[\s\S]*?<\/head>/gi, " ")
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ");
  return countWords(stripHtml(text));
}

function buildSrcsRecord(sourceEpub: Uint8Array): Uint8Array {
  const header = new Uint8Array(16);
  const view = new DataView(header.buffer);

  writeAscii(header, 0, "SRCS");
  view.setUint32(4, 16, false);
  view.setUint32(8, sourceEpub.length, false);
  view.setUint32(12, 1, false);

  return padToFour(concatBytes([header, sourceEpub]));
}

function buildKf8Section(
  metadata: LyceumBookMetadata,
  textual: LyceumTextualContent,
  sourceEpub: Uint8Array = new Uint8Array(),
  fontSizes: "kindle" | "original" = "kindle",
): Kf8BuildResult {
  const {
    combinedHtml,
    skeletons,
    fragments,
    maxFragmentLength,
    unresolvedInternalLinkCount,
    pageOffsets,
    unresolvedPageCount,
  } = buildKf8HtmlParts(metadata, textual);
  const cssBytes = encodeUtf8(buildKf8Css(textual, fontSizes));
  const htmlLength = combinedHtml.length;
  const combinedText = concatBytes([combinedHtml, cssBytes]);
  const textRecordPayloads = splitTextRecordPayloads(combinedText);
  const fdst = buildFdstRecord(htmlLength, combinedText.length);
  const { indx: fragmentIndx, cncx: fragmentCncx } = buildFragmentIndxWithCncx(fragments);
  const skeletonIndx = buildSkeletonIndx(skeletons);
  const { indx: ncxIndx, cncx: ncxCncx, tbsEntries } = buildNcxIndx(metadata, textual, skeletons, fragments, htmlLength);
  const tbsByRecord = buildTbsForTextRecords(tbsEntries, textRecordPayloads.map((record) => record.raw.length));
  const includeTbs = tbsEntries.length > 0;
  const textRecords = buildTextRecordsKf8(textRecordPayloads, tbsByRecord, includeTbs);
  const datp = buildDatpRecord();
  return {
    textRecords,
    textLength: combinedText.length,
    textWords: countFlowWords(combinedHtml),
    htmlLength,
    totalTextLength: combinedText.length,
    extraDataFlags: includeTbs ? 3 : 1,
    fdst,
    fragmentIndx,
    fragmentCncx,
    skeletonIndx,
    ncxIndx,
    ncxCncx,
    datp,
    sourceEpub,
    skeletonCount: skeletons.length,
    fragmentCount: fragments.length,
    maxFragmentLength,
    tbsRecordCount: includeTbs ? textRecordPayloads.length : 0,
    tbsByteCount: Array.from(tbsByRecord.values()).reduce((sum, bytes) => sum + bytes.length, 0),
    unsupportedResourceCount: 0,
    unresolvedInternalLinkCount,
    pageOffsets,
    unresolvedPageCount,
  };
}

function buildPdb(name: string, records: PdbRecord[]): ArrayBuffer {
  const recordListOffset = 78;
  const pdbGap = 2;
  const dataStartOffset = recordListOffset + records.length * 8 + pdbGap;
  const recordOffsets: number[] = [];
  let dataOffset = dataStartOffset;

  for (const record of records) {
    recordOffsets.push(dataOffset);
    dataOffset += record.data.length;
  }

  const output = new Uint8Array(dataOffset);
  const view = new DataView(output.buffer);
  const pdbName = encodeUtf8(clampPdbName(name));
  output.set(pdbName, 0);

  view.setUint16(32, 0, false);
  view.setUint16(34, 0, false);

  const timestamp = pdbTimestamp();
  view.setUint32(36, timestamp, false);
  view.setUint32(40, timestamp, false);
  view.setUint32(44, 0, false);
  view.setUint32(48, 0, false);
  view.setUint32(52, 0, false);
  view.setUint32(56, 0, false);

  writeAscii(output, 60, "BOOK");
  writeAscii(output, 64, "MOBI");

  view.setUint32(68, deterministicId(name), false);
  view.setUint32(72, 0, false);
  view.setUint16(76, records.length, false);

  records.forEach((record, index) => {
    const entryOffset = recordListOffset + index * 8;
    view.setUint32(entryOffset, recordOffsets[index], false);
    view.setUint32(entryOffset + 4, index + 1, false);
    output.set(record.data, recordOffsets[index]);
  });

  return output.buffer;
}

function assertRecordMagic(records: PdbRecord[], index: number, magic: string): void {
  if (index < 0 || index >= records.length) {
    throw new Error(`Record ${index} is outside record table.`);
  }
  const got = decodeUtf8(records[index].data.slice(0, magic.length));
  if (got !== magic) {
    throw new Error(`Record ${index} should start with ${magic}, got ${JSON.stringify(got)}.`);
  }
}

function buildAzw3FromKf8(options: Azw3BuildOptions, kf8: Kf8BuildResult, embedSource: boolean): Azw3BuildResult {
  const textRecordCount = kf8.textRecords.length;
  const imageResources = buildImageResources(options.textual);
  const imageRecords: PdbRecord[] = imageResources.map((image) => ({ data: image.data }));
  const imageResourceCount = imageRecords.length;
  const coverImageOffset = imageResources.findIndex((image) => hasResourceProperty(image.resource, "cover-image"));
  const thumbnailImageOffset = imageResources.findIndex((image) => hasResourceProperty(image.resource, "kindle-thumbnail"));
  const textRecordsByteLength = kf8.textRecords.reduce((sum, record) => sum + record.data.length, 0);
  const textPaddingBytes = (4 - (textRecordsByteLength % 4)) % 4;
  const textPaddingRecords: PdbRecord[] = textPaddingBytes > 0
    ? [{ data: new Uint8Array(textPaddingBytes) }]
    : [];
  const firstKf8IndexRecord = textRecordCount + 1 + textPaddingRecords.length;

  const fragmentIndexRecord = firstKf8IndexRecord;
  const fragmentCncxRecord = fragmentIndexRecord + kf8.fragmentIndx.length;
  const skeletonIndexRecord = fragmentCncxRecord + kf8.fragmentCncx.length;
  const ncxIndexRecord = skeletonIndexRecord + kf8.skeletonIndx.length;
  const ncxCncxRecord = ncxIndexRecord + kf8.ncxIndx.length;
  const firstImageRecord = imageResourceCount > 0
    ? ncxCncxRecord + kf8.ncxCncx.length
    : null;
  const fdstRecord = ncxCncxRecord + kf8.ncxCncx.length + imageResourceCount;
  const datpRecord = fdstRecord + 1;
  const flisRecord = datpRecord + 1;
  const fcisRecord = flisRecord + 1;
  const srcsRecord = embedSource ? fcisRecord + 1 : null;
  const eofRecord = srcsRecord !== null ? srcsRecord + 1 : fcisRecord + 1;
  const firstNonTextRecord = fragmentIndexRecord;
  const firstResourceRecord = firstImageRecord ?? NULL_INDEX;

  const nonBookRecords: PdbRecord[] = [
    ...kf8.fragmentIndx.map((data) => ({ data })),
    ...kf8.fragmentCncx.map((data) => ({ data })),
    ...kf8.skeletonIndx.map((data) => ({ data })),
    ...kf8.ncxIndx.map((data) => ({ data })),
    ...kf8.ncxCncx.map((data) => ({ data })),
    ...imageRecords,
    { data: kf8.fdst },
    { data: kf8.datp },
    { data: buildFlisRecord() },
    { data: buildFcisRecord(kf8.textLength) },
  ];

  if (embedSource) {
    nonBookRecords.push({ data: buildSrcsRecord(kf8.sourceEpub) });
  }

  nonBookRecords.push({ data: buildEofRecord() });

  const recordZero = buildRecordZero({
    metadata: options.metadata,
    rawTextLength: kf8.textLength,
    textRecordCount,
    extraDataFlags: kf8.extraDataFlags,
    firstNonTextRecord,
    firstResourceRecord,
    fdstRecord,
    coverImageOffset: coverImageOffset >= 0 ? coverImageOffset : null,
    thumbnailImageOffset: thumbnailImageOffset >= 0 ? thumbnailImageOffset : null,
    fcisRecord,
    flisRecord,
    srcsRecord,
    ncxIndexRecord,
    fragmentIndexRecord,
    skeletonIndexRecord,
    datpRecord,
    resourceCount: imageResourceCount,
    layout: bookLayout(options.metadata, options.textual, imageResources.some((resource) => resource.mime !== "image")),
  });

  const records: PdbRecord[] = [
    { data: recordZero },
    ...kf8.textRecords,
    ...textPaddingRecords,
    ...nonBookRecords,
  ];

  assertRecordMagic(records, fdstRecord, "FDST");
  assertRecordMagic(records, fragmentIndexRecord, "INDX");
  assertRecordMagic(records, skeletonIndexRecord, "INDX");
  assertRecordMagic(records, ncxIndexRecord, "INDX");
  assertRecordMagic(records, datpRecord, "DATP");
  assertRecordMagic(records, flisRecord, "FLIS");
  assertRecordMagic(records, fcisRecord, "FCIS");
  if (srcsRecord !== null) assertRecordMagic(records, srcsRecord, "SRCS");
  const expectedEof = buildEofRecord();
  const actualEof = records[eofRecord]?.data;
  if (!actualEof || actualEof.length !== expectedEof.length || expectedEof.some((byte, index) => actualEof[index] !== byte)) {
    throw new Error(`Record ${eofRecord} should be the MOBI EOF marker.`);
  }

  const pdbName = clampPdbName(options.metadata.title || "Lyceum Book");
  return {
    buffer: buildPdb(options.metadata.title || "Lyceum Book", records),
    pdbName,
    pageOffsets: kf8.pageOffsets,
    stats: {
      chapterCount: options.textual.chapters.length,
      textRecordCount,
      recordCount: records.length,
      rawTextBytes: kf8.textLength,
      textWords: kf8.textWords,
      extraDataFlags: kf8.extraDataFlags,
      compressedTextBytes: kf8.textRecords.reduce((sum, record) => sum + record.data.length, 0),
      textPaddingBytes,
      compressionRatio: kf8.textLength > 0
        ? Number((kf8.textRecords.reduce((sum, record) => sum + record.data.length, 0) / kf8.textLength).toFixed(4))
        : 1,
      htmlLength: kf8.htmlLength,
      totalTextLength: kf8.totalTextLength,
      skeletonCount: kf8.skeletonCount,
      fragmentCount: kf8.fragmentCount,
      maxFragmentLength: kf8.maxFragmentLength,
      tbsRecordCount: kf8.tbsRecordCount,
      tbsByteCount: kf8.tbsByteCount,
      anchorOffsetCount: 0,
      tocItemCount: options.textual.toc.length,
      maxTocDepth: options.textual.toc.reduce((max, item) => Math.max(max, item.level || 1), 0),
      imageResourceCount,
      firstImageRecord,
      coverImageOffset: coverImageOffset >= 0 ? coverImageOffset : null,
      thumbnailImageOffset: thumbnailImageOffset >= 0 ? thumbnailImageOffset : null,
      unsupportedResourceCount: kf8.unsupportedResourceCount,
      unresolvedInternalLinkCount: kf8.unresolvedInternalLinkCount,
      pageCount: kf8.pageOffsets.length,
      unresolvedPageCount: kf8.unresolvedPageCount,
      fdstRecord,
      fragmentIndexRecord,
      skeletonIndexRecord,
      ncxIndexRecord,
      datpRecord,
      flisRecord,
      fcisRecord,
      srcsRecord,
    },
  };
}

export function buildAzw3(options: Azw3BuildOptions): Azw3BuildResult {
  if (options.embedSource) {
    throw new Error("buildAzw3 com embedSource requer buildAzw3Async para empacotar o EPUB com JSZip.");
  }

  return buildAzw3FromKf8(
    options,
    buildKf8Section(options.metadata, options.textual, new Uint8Array(), options.fontSizes),
    false,
  );
}

export async function buildAzw3Async(options: Azw3BuildOptions): Promise<Azw3BuildResult> {
  const embedSource = options.embedSource ?? false;
  const sourceEpub = embedSource
    ? await buildEmbeddedSourceEpub(options.metadata, options.textual)
    : new Uint8Array();

  return buildAzw3FromKf8(
    options,
    buildKf8Section(options.metadata, options.textual, sourceEpub, options.fontSizes),
    embedSource,
  );
}
