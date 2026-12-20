import { domWindow, parseHtmlDocument, parseXmlDocument, serializeXml } from "../dom/sharedDom";
import { documentFacts, rememberFacts, rewriteXml, type DocumentFacts, type ReferenceElement, type StreamElement } from "../dom/xmlStream";
import {
  escapeXml,
  extractBodyHtml,
  isPlaceholderTitle,
  stripHtml,
  stripXmlDisallowedCharacters,
  wrapTextAsXhtml,
} from "../textual";
import { decodeTextBytes } from "./containerParser";

export interface SanitizedHtmlDocument {
  xhtml: string;
  title?: string;
  headingTitle?: string;
}

const ACTIVE_TAGS = new Set(["script", "form", "object", "embed", "iframe", "video", "audio", "source", "track", "input", "button", "select", "textarea"]);

export function decodeHtmlBytes(bytes: Uint8Array | ArrayBuffer) {
  return decodeTextBytes(bytes);
}

function removeActiveContent(document: Document) {
  const doomed: Element[] = [];
  const walker = document.createTreeWalker(document.documentElement, 1 /* NodeFilter.SHOW_ELEMENT */);
  for (let node = walker.currentNode as Element | null; node; node = walker.nextNode() as Element | null) {
    if (ACTIVE_TAGS.has(node.localName.toLowerCase())) {
      doomed.push(node);
      continue;
    }
    const attributes = node.attributes;
    for (let index = attributes.length - 1; index >= 0; index -= 1) {
      const name = attributes[index]!.name;
      if (name.length > 2 && (name[0] === "o" || name[0] === "O") && /^on/i.test(name)) node.removeAttribute(name);
    }
    if (node.namespaceURI === XHTML_NS && attributes.length) {
      if (normalizeLegacyMarkup(node)) doomed.push(node);
    }
  }
  for (const element of doomed) element.remove();
}

/** Presentational attributes HTML5 dropped, with the CSS property that replaces each. */
const LEGACY_STYLE_ATTRIBUTES: Record<string, Record<string, string>> = {
  table: { cellpadding: "", cellspacing: "border-spacing", width: "width", height: "height", align: "", bgcolor: "background-color" },
  td: { valign: "vertical-align", width: "width", height: "height", align: "text-align", bgcolor: "background-color", nowrap: "" },
  th: { valign: "vertical-align", width: "width", height: "height", align: "text-align", bgcolor: "background-color", nowrap: "" },
  tr: { valign: "vertical-align", align: "text-align", bgcolor: "background-color" },
  col: { width: "width", valign: "vertical-align", align: "text-align" },
  colgroup: { width: "width", valign: "vertical-align", align: "text-align" },
  thead: { valign: "vertical-align", align: "text-align" },
  tbody: { valign: "vertical-align", align: "text-align" },
  tfoot: { valign: "vertical-align", align: "text-align" },
  p: { align: "text-align" },
  div: { align: "text-align" },
  h1: { align: "text-align" }, h2: { align: "text-align" }, h3: { align: "text-align" },
  h4: { align: "text-align" }, h5: { align: "text-align" }, h6: { align: "text-align" },
  hr: { width: "width", size: "height", noshade: "", align: "" },
  body: { bgcolor: "background-color", text: "color", link: "", vlink: "", alink: "" },
  br: { clear: "clear" },
};

/** The attribute methods DOM elements and streamed tags share. */
type LegacyElement = Pick<Element, "localName" | "getAttribute" | "hasAttribute" | "setAttribute" | "removeAttribute">;

function cssLength(value: string) {
  return /^\d+(?:\.\d+)?$/.test(value) ? `${value}px` : value;
}

/**
 * Rewrites XHTML 1.1 markup that is invalid in EPUB 3 content documents:
 * presentational attributes become inline CSS, non-integer image sizes move
 * to CSS, `charset` on links and old `http-equiv` metas go. Returns true when
 * the element itself should be removed.
 */
function normalizeLegacyMarkup(element: LegacyElement): boolean {
  const tag = element.localName.toLowerCase();
  if (tag === "meta") {
    const equiv = element.getAttribute("http-equiv");
    // The document is serialised as UTF-8 XML; any other http-equiv is not
    // valid in EPUB 3 content documents.
    if (equiv !== null && !/^content-security-policy$/i.test(equiv.trim())) return true;
    if (element.hasAttribute("charset")) element.setAttribute("charset", "utf-8");
    return false;
  }
  if (element.hasAttribute("charset") && (tag === "link" || tag === "a" || tag === "script")) element.removeAttribute("charset");
  const styles: string[] = [];
  if (tag === "img" || tag === "canvas" || tag === "iframe" || tag === "video") {
    for (const name of ["width", "height"]) {
      const value = element.getAttribute(name)?.trim();
      if (value === undefined || /^\d+$/.test(value)) continue;
      element.removeAttribute(name);
      const integer = /^(\d+)(?:\.\d+)?\s*(?:px)?$/i.exec(value || "");
      if (integer) element.setAttribute(name, integer[1]!);
      else if (value) styles.push(`${name}: ${value}`);
    }
  }
  const legacy = LEGACY_STYLE_ATTRIBUTES[tag];
  if (legacy) {
    for (const [name, property] of Object.entries(legacy)) {
      const value = element.getAttribute(name);
      if (value === null) continue;
      element.removeAttribute(name);
      if (property && value.trim()) styles.push(`${property}: ${property.includes("color") ? value.trim() : cssLength(value.trim())}`);
    }
  }
  if (tag === "table") {
    const border = element.getAttribute("border");
    if (border !== null && border !== "" && border !== "1") {
      element.removeAttribute("border");
      if (/^\d+$/.test(border) && border !== "0") styles.push(`border: ${border}px solid`);
    }
  }
  if (styles.length) {
    const existing = element.getAttribute("style")?.trim().replace(/;?$/, ";") ?? "";
    element.setAttribute("style", `${styles.join("; ")};${existing ? ` ${existing}` : ""}`);
  }
  return false;
}

const HTML_VOID_ELEMENTS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
const SELF_CLOSING_TAG = /<([A-Za-z][\w:.-]*)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*\/>/g;

/**
 * Chapters are XHTML but are parsed with the HTML parser, which ignores the
 * self-closing slash on non-void elements: `<a id="ch1"/>Title` opens an
 * anchor that swallows the heading, and the parser's formatting-element
 * recovery then clones it (with its id) into the following blocks.
 * Writing such tags as explicit open/close pairs keeps the XML meaning.
 */
export function expandSelfClosingTags(markup: string) {
  return markup.replace(SELF_CLOSING_TAG, (whole, name: string, attrs: string) => (
    HTML_VOID_ELEMENTS.has(name.toLowerCase()) ? whole : `<${name}${attrs}></${name}>`
  ));
}

function ensureDocument(rawHtml: string, title: string) {
  if (/<html\b/i.test(rawHtml)) return rawHtml;
  return wrapTextAsXhtml(title, [stripHtml(rawHtml) || rawHtml]);
}

const XHTML_NS = "http://www.w3.org/1999/xhtml";
const XML_PREDEFINED_ENTITIES = new Set(["amp", "lt", "gt", "quot", "apos"]);
const namedEntityCache = new Map<string, string | null>();

/** Code point text of an HTML named entity, from the HTML parser's own table. */
function decodeNamedEntity(name: string): string | null {
  const cached = namedEntityCache.get(name);
  if (cached !== undefined) return cached;
  const element = domWindow().document.createElement("div");
  element.innerHTML = `&${name};`;
  const text = element.textContent ?? "";
  const decoded = text && text !== `&${name};` ? text : null;
  namedEntityCache.set(name, decoded);
  return decoded;
}

/**
 * XHTML files often use HTML named entities (&nbsp;, &eacute;) that only an
 * external DTD defines; an XML parser rejects them. Rewrite them as numeric
 * character references so the strict parse can succeed.
 */
export function numericEntitiesForXml(markup: string) {
  return markup.replace(/&([A-Za-z][A-Za-z0-9]*);/g, (match, name: string) => {
    if (XML_PREDEFINED_ENTITIES.has(name)) return match;
    const decoded = decodeNamedEntity(name);
    if (decoded === null) return `&amp;${name};`;
    return Array.from(decoded, (char) => `&#${char.codePointAt(0)};`).join("");
  });
}

export type ParseMode = "xml" | "html";

/**
 * Parses a content document. XHTML is parsed as XML, so self-closed tags
 * (`<title/>`, `<a id="x"/>`, `<span/>`) mean what they say. Only when the
 * strict parse fails (or the file is not XHTML at all) does it fall back to
 * the HTML parser, after writing self-closed non-void tags as open/close
 * pairs so even recovered files keep their structure.
 */
export function parseContentDocument(markup: string): { document: Document; mode: ParseMode; xmlError?: string } {
  const looksLikeXhtml = LOOKS_LIKE_XHTML.test(markup) || /^\s*(?:\uFEFF)?<\?xml\b/.test(markup);
  let xmlError: string | undefined;
  if (looksLikeXhtml) {
    try {
      const document = parseXmlDocument(prepareForXml(markup));
      const root = document.documentElement;
      if (root && root.localName === "html" && root.namespaceURI === XHTML_NS) return { document, mode: "xml" };
      xmlError = "root element is not XHTML <html>";
    } catch (error) {
      xmlError = error instanceof Error ? error.message.split("\n")[0] : String(error);
    }
  }
  return { document: parseHtmlDocument(expandSelfClosingTags(markup)), mode: "html", xmlError };
}

function ensureXhtmlNamespaces(document: Document, rawHtml: string, mode: ParseMode) {
  const root = document.documentElement;
  if (mode === "html") {
    // XMLSerializer emits the HTML element namespace itself. Keeping the parsed
    // xmlns attribute would serialize a duplicate attribute and invalidate XML.
    root.removeAttribute("xmlns");
  }
  if (/\bepub:/i.test(rawHtml) && !root.hasAttribute("xmlns:epub")) {
    root.setAttributeNS("http://www.w3.org/2000/xmlns/", "xmlns:epub", "http://www.idpf.org/2007/ops");
  }
  if (/\bxlink:/i.test(rawHtml) && !root.hasAttribute("xmlns:xlink")) {
    root.setAttributeNS("http://www.w3.org/2000/xmlns/", "xmlns:xlink", "http://www.w3.org/1999/xlink");
  }
}

function childElement(parent: Element | null | undefined, localName: string): Element | null {
  for (let child = parent?.firstElementChild ?? null; child; child = child.nextElementSibling) {
    if (child.localName === localName) return child;
  }
  return null;
}

function headElement(document: Document) {
  const root = document.documentElement;
  let head = childElement(root, "head");
  if (!head) {
    head = document.createElementNS(XHTML_NS, "head");
    root.insertBefore(head, root.firstChild);
  }
  return head;
}

function bodyElement(document: Document) {
  return childElement(document.documentElement, "body");
}

const NON_CONTENT_ELEMENTS = new Set(["script", "style", "link", "meta"]);
const HEADING = /^h[1-6]$/;

function firstHeadingElement(root: Element | null): Element | null {
  return root?.querySelector("h1,h2,h3,h4,h5,h6") ?? null;
}

/**
 * Sets the document title and replaces a placeholder first heading. Walks
 * siblings directly: collecting `body.children` into an array is linear per
 * call in jsdom and made huge chapters quadratic.
 */
function normalizeTitle(document: Document, title: string, replaceExisting: boolean) {
  const head = headElement(document);
  let titleElement = childElement(head, "title");
  if (!titleElement) {
    titleElement = document.createElementNS(XHTML_NS, "title");
    head.insertBefore(titleElement, head.firstChild);
  }
  if (replaceExisting || !titleElement.textContent?.trim()) titleElement.textContent = title;

  let firstBodyElement: Element | null = bodyElement(document)?.firstElementChild ?? null;
  while (firstBodyElement && NON_CONTENT_ELEMENTS.has(firstBodyElement.localName.toLowerCase())) {
    firstBodyElement = firstBodyElement.nextElementSibling;
  }
  if (!firstBodyElement) return;
  const heading = HEADING.test(firstBodyElement.localName.toLowerCase()) ? firstBodyElement : firstHeadingElement(firstBodyElement);
  if (heading && isPlaceholderTitle(stripHtml(heading.textContent || ""))) heading.textContent = title;
}

export { stripXmlDisallowedCharacters };

function serializeXhtml(document: Document) {
  return `${XHTML_PROLOG}${stripXmlDisallowedCharacters(serializeXml(document.documentElement))}`;
}

/** The facts of a parsed document, for markup streaming does not support. */
function factsFromDocument(document: Document): DocumentFacts {
  const references: ReferenceElement[] = [];
  for (const element of Array.from(document.querySelectorAll("[href],[src],[data],[poster],[srcset],[style],image"))) {
    const reference: ReferenceElement = { localName: element.localName };
    for (const name of ["href", "src", "data", "poster", "srcset", "style"] as const) {
      const value = element.getAttribute(name);
      if (value !== null) reference[name] = value;
    }
    const xlinkHref = element.getAttribute("xlink:href");
    if (xlinkHref !== null) reference.xlinkHref = xlinkHref;
    references.push(reference);
  }
  return {
    rootName: document.documentElement?.localName ?? "",
    ids: Array.from(document.querySelectorAll("[id]")).map((element) => element.getAttribute("id") || ""),
    references,
    styles: Array.from(document.querySelectorAll("style")).map((style) => style.textContent || ""),
  };
}

/** Ids and references of a content document, or why it is not valid XHTML. */
export function inspectXhtml(xhtml: string, label = "Documento XHTML"): { facts: DocumentFacts; error?: undefined } | { facts?: undefined; error: string } {
  try {
    // The DOM parse throws with the reason when the markup is malformed.
    const facts = documentFacts(xhtml) ?? factsFromDocument(parseXmlDocument(xhtml));
    if (facts.rootName.toLowerCase() !== "html") return { error: `${label}: elemento raiz <html> ausente.` };
    return { facts };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { error: `${label}: XML invalido (${detail}).` };
  }
}

export function validateXhtmlDocument(xhtml: string, label = "Documento XHTML") {
  const parsed = inspectXhtml(xhtml, label);
  return parsed.facts ? { valid: true as const } : { valid: false as const, error: parsed.error };
}

export function assertValidXhtmlDocument(xhtml: string, label?: string) {
  const validation = validateXhtmlDocument(xhtml, label);
  if (!validation.valid) throw new Error(validation.error);
}

/** Words of the visible body text (head, scripts and styles excluded). */
export function countBodyWords(markup: string) {
  const body = markup.match(/<body\b[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? markup.replace(/<head\b[\s\S]*?<\/head>/i, "");
  return countWords(stripHtml(body));
}

const CharClass = { Space: 1, Word: 2, Other: 3 } as const;
/** Class of each UTF-16 unit, filled in as characters are met. */
const charClasses = new Uint8Array(0x10000);

function classifyChar(code: number): number {
  const char = String.fromCharCode(code);
  const charClass = /\s/.test(char) ? CharClass.Space : /[\p{L}\p{N}]/u.test(char) ? CharClass.Word : CharClass.Other;
  charClasses[code] = charClass;
  return charClass;
}

/** Words of plain text: tokens with a letter or digit (markup and dashes do not count). */
export function countWords(text: string) {
  let count = 0;
  let counted = false;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    const charClass = charClasses[code] || classifyChar(code);
    if (charClass === CharClass.Space) counted = false;
    else if (!counted && (charClass === CharClass.Word
      || (code >= 0xd800 && code <= 0xdbff && /[\p{L}\p{N}]/u.test(String.fromCodePoint(text.codePointAt(index)!))))) {
      counted = true;
      count += 1;
    }
  }
  return count;
}

/** Share of words lost that turns into a loud warning (never silent loss). */
export const WORD_LOSS_WARNING_RATIO = 0.01;

export function wordLossWarning(label: string, inputWords: number, outputWords: number): string | undefined {
  if (inputWords < 20) return undefined;
  const lost = inputWords - outputWords;
  if (lost / inputWords <= WORD_LOSS_WARNING_RATIO) return undefined;
  return `TEXT LOSS: ${label} kept ${outputWords} of ${inputWords} words (${((lost / inputWords) * 100).toFixed(1)}% lost).`;
}

const LOOKS_LIKE_XHTML = /<html\b[^>]*\bxmlns\s*=\s*["']http:\/\/www\.w3\.org\/1999\/xhtml["']/i;
const XHTML_PROLOG = `<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n`;

/** Markup as the strict parser needs it: numeric entities, no forbidden characters. */
function prepareForXml(markup: string) {
  return stripXmlDisallowedCharacters(numericEntitiesForXml(markup.replace(/^\uFEFF/, "")));
}

/** Facts of a source document as it came in the book; null unless it is well-formed XHTML. */
export function contentDocumentFacts(markup: string): DocumentFacts | null {
  try {
    const { facts } = rewriteXml(prepareForXml(markup));
    return facts.rootName === "html" ? facts : null;
  } catch {
    return null;
  }
}

/**
 * Sanitises well-formed XHTML in a single streaming pass, with the result the
 * DOM path gives. Returns null for anything that needs the DOM: malformed
 * markup, missing head/title/body, a placeholder heading to rewrite.
 */
function sanitizeXhtmlStream(prepared: string, rawHtml: string, title: string, options: SanitizeOptions) {
  if (!LOOKS_LIKE_XHTML.test(prepared) && !/^\s*(?:\uFEFF)?<\?xml\b/.test(prepared)) return null;
  const needsEpub = /\bepub:/i.test(rawHtml);
  const needsXlink = /\bxlink:/i.test(rawHtml);
  let headSeen = false;
  let bodySeen = false;
  let inHead = false;
  let inBody = false;
  let titleStart = -1;
  let titleEnd = -1;
  let titleText = "";
  let titleDepth = -1;
  let headingDepth = -1;
  let headingSeen = false;
  let headingText = "";
  let unsupported = false;

  const open = (element: StreamElement, depth: number): void | "remove" => {
    const name = element.localName.toLowerCase();
    if (depth === 0) {
      if (element.localName !== "html" || element.namespaceURI !== XHTML_NS) unsupported = true;
      if (needsEpub && !element.hasAttribute("xmlns:epub")) element.declareNamespace("epub", "http://www.idpf.org/2007/ops");
      if (needsXlink && !element.hasAttribute("xmlns:xlink")) element.declareNamespace("xlink", "http://www.w3.org/1999/xlink");
    }
    if (ACTIVE_TAGS.has(name)) return "remove";
    const attributes = element.attributes;
    for (let index = attributes.length - 1; index >= 0; index -= 1) {
      if (/^on./i.test(attributes[index]!.name)) attributes.splice(index, 1);
    }
    if (element.namespaceURI === XHTML_NS && attributes.length && normalizeLegacyMarkup(element)) return "remove";
  };
  const opened = (element: StreamElement, depth: number, position: number) => {
    if (depth === 1) {
      if (element.localName === "head" && !headSeen) headSeen = inHead = true;
      else if (element.localName === "body" && !bodySeen) bodySeen = inBody = true;
    } else if (inHead && depth === 2 && titleStart < 0 && element.localName === "title") {
      titleStart = position;
      titleDepth = depth;
    } else if (inBody && !headingSeen && HEADING.test(element.localName)) {
      headingSeen = true;
      headingDepth = depth;
    }
  };
  const closing = (_element: StreamElement, depth: number, position: number) => {
    if (depth === 1) inHead = inBody = false;
    if (depth === titleDepth) {
      titleEnd = position;
      titleDepth = -1;
    }
    if (depth === headingDepth) headingDepth = -1;
  };
  const text = (value: string) => {
    if (titleDepth >= 0) titleText += value;
    if (headingDepth >= 0) headingText += value;
  };

  let rewritten: { xml: string; facts: DocumentFacts };
  try {
    rewritten = rewriteXml(prepareForXml(prepared), { open, opened, closing, text });
  } catch {
    return null;
  }
  if (unsupported || !headSeen || !bodySeen || titleStart < 0) return null;
  const htmlTitle = stripHtml(titleText) || undefined;
  const headingTitle = stripHtml(headingText) || undefined;
  // A blank or placeholder heading may have to take the title: DOM work.
  if (headingSeen && isPlaceholderTitle(headingTitle)) return null;
  const finalTitle = options.chooseTitle ? options.chooseTitle({ title: htmlTitle, headingTitle }) : title;
  const body = isPlaceholderTitle(htmlTitle) || !titleText.trim()
    ? `${rewritten.xml.slice(0, titleStart)}${escapeXml(finalTitle).replace(/&quot;/g, "\"")}${rewritten.xml.slice(titleEnd)}`
    : rewritten.xml;
  const xhtml = `${XHTML_PROLOG}${body}`;
  // A literal CR (from `&#13;`) would become a line feed on the next parse.
  const sanitized = !isPlaceholderTitle(finalTitle) && !xhtml.includes("\r");
  rememberFacts(xhtml, { ...rewritten.facts, sanitized });
  return { xhtml, htmlTitle, headingTitle, finalTitle };
}

export interface SanitizeOptions {
  /** Picks the final title from the document's own <title> and first heading. */
  chooseTitle?: (found: { title?: string; headingTitle?: string }) => string;
}

export interface SanitizedHtmlDocumentDetails extends SanitizedHtmlDocument {
  mode: ParseMode;
  /** Why the strict XML parse failed, when the HTML fallback was used. */
  xmlError?: string;
  inputWords: number;
  outputWords: number;
  finalTitle: string;
}

export function sanitizeHtmlDocumentDetailed(rawHtml: string, title: string, options: SanitizeOptions = {}): SanitizedHtmlDocumentDetails {
  const prepared = ensureDocument(rawHtml, title);
  const streamed = sanitizeXhtmlStream(prepared, rawHtml, title, options);
  if (streamed) {
    return {
      xhtml: streamed.xhtml,
      title: streamed.htmlTitle,
      headingTitle: streamed.headingTitle,
      mode: "xml",
      inputWords: countBodyWords(prepared),
      outputWords: countBodyWords(streamed.xhtml),
      finalTitle: streamed.finalTitle,
    };
  }
  const { document, mode, xmlError } = parseContentDocument(prepared);
  const head = childElement(document.documentElement, "head");
  const htmlTitle = stripHtml(childElement(head, "title")?.textContent || "") || undefined;
  const headingTitle = stripHtml(firstHeadingElement(bodyElement(document))?.textContent || "") || undefined;
  const finalTitle = options.chooseTitle ? options.chooseTitle({ title: htmlTitle, headingTitle }) : title;
  removeActiveContent(document);
  ensureXhtmlNamespaces(document, rawHtml, mode);
  normalizeTitle(document, finalTitle, isPlaceholderTitle(htmlTitle));
  const xhtml = serializeXhtml(document);
  // The XML path serialises a DOM that came from a well-formed document; only
  // the recovered HTML path needs the round-trip check.
  if (mode === "html") assertValidXhtmlDocument(xhtml, finalTitle);
  return {
    xhtml,
    title: htmlTitle,
    headingTitle,
    mode,
    xmlError,
    inputWords: countBodyWords(prepared),
    outputWords: countBodyWords(xhtml),
    finalTitle,
  };
}

export function sanitizeHtmlDocument(rawHtml: string, title: string): SanitizedHtmlDocument {
  const { xhtml, title: htmlTitle, headingTitle } = sanitizeHtmlDocumentDetailed(rawHtml, title);
  return { xhtml, title: htmlTitle, headingTitle };
}

export function hasMeaningfulHtmlContent(xhtml: string) {
  return Boolean(stripHtml(extractBodyHtml(xhtml)))
    || /<(img|svg|math|table|figure|ruby|blockquote)\b/i.test(xhtml);
}
