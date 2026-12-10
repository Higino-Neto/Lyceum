/**
 * One shared jsdom window for parsing and serialising documents.
 *
 * `new JSDOM(markup)` builds a complete browser window (hundreds of
 * interface objects) for every document; a conversion parses each chapter
 * several times, so a 365-chapter book created thousands of windows and
 * spent most of its time and memory there. DOMParser/XMLSerializer from a
 * single window produce plain Documents instead.
 */
import { JSDOM } from "jsdom";

type DOMWindow = JSDOM["window"];

let sharedWindow: DOMWindow | undefined;

export function domWindow(): DOMWindow {
  sharedWindow ??= new JSDOM("").window;
  return sharedWindow;
}

export class XmlParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "XmlParseError";
  }
}

const PARSER_ERROR_NS = "http://www.mozilla.org/newlayout/xml/parsererror.xml";

function parserErrorMessage(document: Document): string | null {
  const root = document.documentElement;
  if (!root) return "empty document";
  if (root.localName === "parsererror" || root.namespaceURI === PARSER_ERROR_NS) {
    return (root.textContent || "XML parse error").trim().split("\n")[0]!;
  }
  return null;
}

export type XmlMimeType = "application/xhtml+xml" | "application/xml" | "text/xml" | "image/svg+xml";

/** Parses XML strictly; throws {@link XmlParseError} on malformed input. */
export function parseXmlDocument(markup: string, type: XmlMimeType = "application/xhtml+xml"): Document {
  const window = domWindow();
  const document = new window.DOMParser().parseFromString(markup, type) as unknown as Document;
  const error = parserErrorMessage(document);
  if (error) throw new XmlParseError(error);
  return document;
}

/** Parses HTML with the recovering HTML5 parser. */
export function parseHtmlDocument(markup: string): Document {
  const window = domWindow();
  return new window.DOMParser().parseFromString(markup, "text/html") as unknown as Document;
}

export function serializeXml(node: Node): string {
  const window = domWindow();
  return new window.XMLSerializer().serializeToString(node as never);
}

/** Serialises an XHTML document with the declaration and doctype the package uses. */
export function serializeXhtmlDocument(document: Document): string {
  return `<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n${serializeXml(document.documentElement)}`;
}
