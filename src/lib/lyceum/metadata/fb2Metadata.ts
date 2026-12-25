/**
 * FictionBook 2 metadata: read and write the `<description>` block
 * (title-info, publish-info) and the cover picture of .fb2 and .fb2.zip files.
 */
import { joinTags, splitTags } from "../../../core/library/valueLists";
import fs from "node:fs";
import JSZip from "jszip";
import { JSDOM } from "jsdom";
import type { BookFileMetadataFields } from "./formats";

const FB2_NS = "http://www.gribuser.ru/xml/fictionbook/2.0";
const XLINK_NS = "http://www.w3.org/1999/xlink";

export interface Fb2File {
  xml: string;
  /** Name of the .fb2 entry when the book is zipped. */
  zipEntry?: string;
  zip?: JSZip;
}

function decode(bytes: Buffer): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  const declared = /encoding\s*=\s*["']([\w-]+)["']/i.exec(bytes.toString("latin1", 0, 200))?.[1];
  try {
    return new TextDecoder(declared || "utf-8").decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

export async function loadFb2File(filePath: string): Promise<Fb2File> {
  const bytes = await fs.promises.readFile(filePath);
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return { xml: decode(bytes) };
  const zip = await JSZip.loadAsync(bytes);
  const entry = Object.values(zip.files).find((file) => !file.dir && file.name.toLowerCase().endsWith(".fb2"));
  if (!entry) throw new Error("ZIP archive without a .fb2 book.");
  return { xml: decode(Buffer.from(await entry.async("uint8array"))), zipEntry: entry.name, zip };
}

function parse(xml: string) {
  const dom = new JSDOM(xml, { contentType: "text/xml" });
  const document = dom.window.document;
  if (document.getElementsByTagName("parsererror").length || document.documentElement.localName !== "FictionBook") {
    throw new Error("Not a valid FictionBook document.");
  }
  return { dom, document };
}

function children(element: Element | null | undefined, name: string): Element[] {
  return element ? Array.from(element.children).filter((child) => child.localName === name) : [];
}

function child(element: Element | null | undefined, name: string): Element | undefined {
  return children(element, name)[0];
}

function text(element: Element | null | undefined): string | undefined {
  const value = element?.textContent?.replace(/\s+/g, " ").trim();
  return value || undefined;
}

function authorName(author: Element): string | undefined {
  const nickname = text(child(author, "nickname"));
  const parts = ["first-name", "middle-name", "last-name"].map((name) => text(child(author, name))).filter(Boolean);
  return parts.length ? parts.join(" ") : nickname;
}

function authorSortName(author: Element): string | undefined {
  const last = text(child(author, "last-name"));
  const rest = ["first-name", "middle-name"].map((name) => text(child(author, name))).filter(Boolean).join(" ");
  if (!last) return undefined;
  return rest ? `${last}, ${rest}` : last;
}

function sections(document: Document) {
  const description = child(document.documentElement, "description");
  return {
    description,
    titleInfo: child(description, "title-info"),
    publishInfo: child(description, "publish-info"),
    documentInfo: child(description, "document-info"),
  };
}

export function readFb2MetadataXml(xml: string): BookFileMetadataFields {
  const { document } = parse(xml);
  const { titleInfo, publishInfo, documentInfo } = sections(document);
  const authors = children(titleInfo, "author");
  const sequence = child(titleInfo, "sequence");
  const genres = children(titleInfo, "genre").map(text).filter((value): value is string => Boolean(value));
  const keywords = splitTags(text(child(titleInfo, "keywords")));
  const isbn = text(child(publishInfo, "isbn"));
  const date = child(titleInfo, "date");
  const subjects = [...new Set([...genres, ...keywords])];
  return {
    title: text(child(titleInfo, "book-title")),
    author: authors.map(authorName).filter(Boolean).join(" & ") || undefined,
    authorSort: authors[0] ? authorSortName(authors[0]) : undefined,
    description: text(child(titleInfo, "annotation")),
    language: text(child(titleInfo, "lang")),
    subject: joinTags(subjects) || undefined,
    series: sequence?.getAttribute("name")?.trim() || undefined,
    seriesIndex: sequence?.getAttribute("number")?.trim() || undefined,
    publisher: text(child(publishInfo, "publisher")),
    publishDate: date?.getAttribute("value")?.trim() || text(date) || text(child(publishInfo, "year")),
    isbn,
    identifier: text(child(documentInfo, "id")),
  };
}

function ensure(document: Document, parent: Element, name: string, before?: string[]): Element {
  const existing = child(parent, name);
  if (existing) return existing;
  const created = document.createElementNS(parent.namespaceURI || FB2_NS, name);
  const anchor = before?.map((candidate) => child(parent, candidate)).find(Boolean);
  parent.insertBefore(created, anchor ?? null);
  return created;
}

function setText(document: Document, parent: Element, name: string, value: string | undefined, before?: string[]) {
  if (value === undefined) return;
  const existing = child(parent, name);
  if (!value.trim()) {
    existing?.remove();
    return;
  }
  const element = existing ?? ensure(document, parent, name, before);
  element.textContent = value.trim();
}

/** title-info children in schema order (an element is inserted before the first later sibling). */
const TITLE_INFO_ORDER = ["genre", "author", "book-title", "annotation", "keywords", "date", "coverpage", "lang", "src-lang", "translator", "sequence"];

function laterSiblings(order: string[], name: string) {
  return order.slice(order.indexOf(name) + 1);
}

function splitPersonName(name: string) {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return { nickname: parts[0]! };
  return { first: parts[0]!, middle: parts.slice(1, -1).join(" ") || undefined, last: parts[parts.length - 1]! };
}

/** Applies the defined fields (undefined: untouched, "": removed). */
export function writeFb2MetadataXml(xml: string, metadata: BookFileMetadataFields): string {
  const { dom, document } = parse(xml);
  const root = document.documentElement;
  const description = ensure(document, root, "description", ["body"]);
  const titleInfo = ensure(document, description, "title-info");
  const ns = root.namespaceURI || FB2_NS;
  const make = (name: string) => document.createElementNS(ns, name);

  if (metadata.author !== undefined) {
    for (const author of children(titleInfo, "author")) author.remove();
    const names = metadata.author.split(/\s*(?:&|;)\s*/).map((name) => name.trim()).filter(Boolean);
    const anchor = laterSiblings(TITLE_INFO_ORDER, "author").map((name) => child(titleInfo, name)).find(Boolean) ?? null;
    for (const name of names) {
      const author = make("author");
      const parts = splitPersonName(name);
      const add = (tag: string, value: string | undefined) => {
        if (!value) return;
        const element = make(tag);
        element.textContent = value;
        author.appendChild(element);
      };
      if ("nickname" in parts) add("nickname", parts.nickname);
      else {
        add("first-name", parts.first);
        add("middle-name", parts.middle);
        add("last-name", parts.last);
      }
      titleInfo.insertBefore(author, anchor);
    }
  }
  setText(document, titleInfo, "book-title", metadata.title, laterSiblings(TITLE_INFO_ORDER, "book-title"));
  if (metadata.description !== undefined) {
    const existing = child(titleInfo, "annotation");
    if (!metadata.description.trim()) existing?.remove();
    else {
      const annotation = existing ?? ensure(document, titleInfo, "annotation", laterSiblings(TITLE_INFO_ORDER, "annotation"));
      while (annotation.firstChild) annotation.removeChild(annotation.firstChild);
      for (const paragraph of metadata.description.split(/\n\s*\n/).map((value) => value.trim()).filter(Boolean)) {
        const p = make("p");
        p.textContent = paragraph;
        annotation.appendChild(p);
      }
    }
  }
  if (metadata.subject !== undefined) {
    const values = splitTags(metadata.subject);
    setText(document, titleInfo, "keywords", joinTags(values), laterSiblings(TITLE_INFO_ORDER, "keywords"));
    // Most readers list the genres and ignore the keywords: the tags go in both.
    for (const genre of children(titleInfo, "genre")) genre.remove();
    const anchor = laterSiblings(TITLE_INFO_ORDER, "genre").map((name) => child(titleInfo, name)).find(Boolean) ?? null;
    for (const value of values) {
      const genre = make("genre");
      genre.textContent = value;
      titleInfo.insertBefore(genre, anchor);
    }
  }
  if (metadata.publishDate !== undefined) {
    const existing = child(titleInfo, "date");
    if (!metadata.publishDate.trim()) existing?.remove();
    else {
      const date = existing ?? ensure(document, titleInfo, "date", laterSiblings(TITLE_INFO_ORDER, "date"));
      date.textContent = metadata.publishDate.trim().slice(0, 10);
      if (/^\d{4}(-\d{2}(-\d{2})?)?/.test(metadata.publishDate.trim())) date.setAttribute("value", metadata.publishDate.trim().slice(0, 10));
    }
  }
  setText(document, titleInfo, "lang", metadata.language, laterSiblings(TITLE_INFO_ORDER, "lang"));
  if (metadata.series !== undefined) {
    const existing = child(titleInfo, "sequence");
    if (!metadata.series.trim()) existing?.remove();
    else {
      const sequence = existing ?? ensure(document, titleInfo, "sequence");
      sequence.setAttribute("name", metadata.series.trim());
      const index = metadata.seriesIndex?.trim();
      if (index && /^\d+$/.test(index)) sequence.setAttribute("number", index);
      else if (index === "") sequence.removeAttribute("number");
    }
  } else if (metadata.seriesIndex !== undefined) {
    const sequence = child(titleInfo, "sequence");
    if (sequence && /^\d+$/.test(metadata.seriesIndex.trim())) sequence.setAttribute("number", metadata.seriesIndex.trim());
  }
  if (metadata.publisher !== undefined || metadata.isbn !== undefined || metadata.publishDate !== undefined) {
    const publishInfo = ensure(document, description, "publish-info", ["custom-info", "output"]);
    setText(document, publishInfo, "publisher", metadata.publisher, ["city", "year", "isbn", "sequence"]);
    setText(document, publishInfo, "year", metadata.publishDate === undefined ? undefined : /^\d{4}/.exec(metadata.publishDate.trim())?.[0] ?? "", ["isbn", "sequence"]);
    setText(document, publishInfo, "isbn", metadata.isbn, ["sequence"]);
    if (!publishInfo.children.length) publishInfo.remove();
  }
  const serialized = new dom.window.XMLSerializer().serializeToString(document);
  return serialized.startsWith("<?xml") ? serialized : `<?xml version="1.0" encoding="UTF-8"?>\n${serialized}`;
}

/** The coverpage image of the book, if any. */
export function readFb2CoverXml(xml: string): { data: Buffer; mediaType: string } | null {
  const { document } = parse(xml);
  const { titleInfo } = sections(document);
  const image = child(child(titleInfo, "coverpage"), "image");
  const href = image?.getAttributeNS(XLINK_NS, "href") || image?.getAttribute("l:href") || image?.getAttribute("xlink:href");
  if (!href?.startsWith("#")) return null;
  const binary = children(document.documentElement, "binary").find((element) => element.getAttribute("id") === href.slice(1));
  if (!binary) return null;
  return {
    data: Buffer.from((binary.textContent || "").replace(/\s+/g, ""), "base64"),
    mediaType: binary.getAttribute("content-type") || "image/jpeg",
  };
}

/** Replaces (or adds) the coverpage image. */
export function writeFb2CoverXml(xml: string, image: Buffer, mediaType: string): string {
  const { dom, document } = parse(xml);
  const root = document.documentElement;
  const ns = root.namespaceURI || FB2_NS;
  const description = ensure(document, root, "description", ["body"]);
  const titleInfo = ensure(document, description, "title-info");
  const id = "lyceum-cover";
  for (const binary of children(root, "binary").filter((element) => element.getAttribute("id") === id)) binary.remove();
  const binary = document.createElementNS(ns, "binary");
  binary.setAttribute("id", id);
  binary.setAttribute("content-type", mediaType);
  binary.textContent = image.toString("base64");
  root.appendChild(binary);
  child(titleInfo, "coverpage")?.remove();
  const coverpage = document.createElementNS(ns, "coverpage");
  const imageElement = document.createElementNS(ns, "image");
  if (!root.getAttribute("xmlns:l") && !root.getAttribute("xmlns:xlink")) root.setAttributeNS("http://www.w3.org/2000/xmlns/", "xmlns:l", XLINK_NS);
  const prefix = root.getAttribute("xmlns:l") === XLINK_NS ? "l" : root.getAttribute("xmlns:xlink") === XLINK_NS ? "xlink" : "l";
  imageElement.setAttributeNS(XLINK_NS, `${prefix}:href`, `#${id}`);
  coverpage.appendChild(imageElement);
  const anchor = laterSiblings(TITLE_INFO_ORDER, "coverpage").map((name) => child(titleInfo, name)).find(Boolean) ?? null;
  titleInfo.insertBefore(coverpage, anchor);
  const serialized = new dom.window.XMLSerializer().serializeToString(document);
  return serialized.startsWith("<?xml") ? serialized : `<?xml version="1.0" encoding="UTF-8"?>\n${serialized}`;
}

/** Writes the XML back (into the zip when the book was zipped). */
export async function saveFb2File(file: Fb2File, xml: string): Promise<Buffer> {
  // Normalise the declared encoding: the serialized text is always UTF-8.
  const utf8 = xml.replace(/^<\?xml([^?]*)encoding\s*=\s*["'][^"']*["']/, '<?xml$1encoding="UTF-8"');
  if (!file.zip || !file.zipEntry) return Buffer.from(utf8, "utf8");
  file.zip.file(file.zipEntry, utf8);
  return file.zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
