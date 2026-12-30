/**
 * Streaming rewrite of well-formed XML, for the passes every conversion runs
 * over every chapter. Building a DOM costs far more than the work done on it;
 * these passes only look at tags and attributes, so they run on parser events
 * and write the result as they go.
 *
 * The output is what parsing with {@link parseXmlDocument}, making the same
 * changes and serialising with {@link serializeXml} gives. Constructs whose
 * DOM serialisation has special rules (generated prefixes, `<template>`)
 * throw {@link XmlStreamUnsupported}; callers then take the DOM path.
 */
import { SaxesParser } from "saxes";

export const XHTML_NAMESPACE = "http://www.w3.org/1999/xhtml";
const XML_NAMESPACE = "http://www.w3.org/XML/1998/namespace";
const XMLNS_NAMESPACE = "http://www.w3.org/2000/xmlns/";

/** Void elements of the XML serialisation algorithm. */
const VOID_ELEMENTS = new Set([
  "area", "base", "basefont", "bgsound", "br", "col", "embed", "frame", "hr", "img",
  "input", "keygen", "link", "menuitem", "meta", "param", "source", "track", "wbr",
]);

/** The document cannot be rewritten in streaming; use the DOM instead. */
export class XmlStreamUnsupported extends Error {}

export interface StreamAttribute {
  name: string;
  prefix: string;
  local: string;
  uri: string;
  value: string;
}

/** An open tag, with the attribute methods of a DOM element. */
export class StreamElement {
  constructor(
    readonly localName: string,
    readonly prefix: string,
    readonly namespaceURI: string,
    readonly attributes: StreamAttribute[],
  ) {}

  private find(name: string) {
    for (const attribute of this.attributes) if (attribute.name === name) return attribute;
    return undefined;
  }

  getAttribute(name: string): string | null {
    return this.find(name)?.value ?? null;
  }

  hasAttribute(name: string) {
    return this.find(name) !== undefined;
  }

  setAttribute(name: string, value: string) {
    const existing = this.find(name);
    if (existing) existing.value = value;
    else this.attributes.push({ name, prefix: "", local: name, uri: "", value });
  }

  removeAttribute(name: string) {
    const index = this.attributes.findIndex((attribute) => attribute.name === name);
    if (index >= 0) this.attributes.splice(index, 1);
  }

  /** Declares a namespace prefix on this element. */
  declareNamespace(prefix: string, uri: string) {
    this.attributes.push({ name: `xmlns:${prefix}`, prefix: "xmlns", local: prefix, uri: XMLNS_NAMESPACE, value: uri });
  }
}

/** An element that names other files or ids, with the attributes that do it. */
export interface ReferenceElement {
  localName: string;
  href?: string;
  src?: string;
  data?: string;
  poster?: string;
  srcset?: string;
  style?: string;
  xlinkHref?: string;
}

/** What validators and repairs ask about a document, gathered in one pass. */
export interface DocumentFacts {
  rootName: string;
  /** Every id in document order, repeated ones included. */
  ids: string[];
  references: ReferenceElement[];
  /** Text of each <style> element. */
  styles: string[];
  /** Written by the sanitizer with a real title: sanitising again is a no-op. */
  sanitized?: boolean;
}

export interface XmlStreamHandlers {
  /** May change the attributes; return "remove" to drop the element with its content. */
  open?: (element: StreamElement, depth: number) => void | "remove";
  /** Called for kept and removed elements alike; `position` is the output length so far. */
  opened?: (element: StreamElement, depth: number, position: number) => void;
  closing?: (element: StreamElement, depth: number, position: number) => void;
  /**
   * Character data as the document has it, also inside removed elements.
   * `parent` is the element it is in; a returned string is written instead,
   * as markup.
   */
  text?: (text: string, parent: StreamElement, cdata: boolean) => string | void;
}

type PrefixMap = Map<string, string[]>;

interface OpenElement {
  element: StreamElement;
  qualifiedName: string;
  inheritedNamespace: string;
  prefixes: PrefixMap;
}

export function escapeText(value: string) {
  if (!/[&<>]/.test(value)) return value;
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function escapeAttribute(value: string) {
  if (!/[&"<>\t\n\r]/.test(value)) return value;
  return value
    .replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/\t/g, "&#x9;").replace(/\n/g, "&#xA;").replace(/\r/g, "&#xD;");
}

function referenceOf(element: StreamElement): ReferenceElement | null {
  let reference: ReferenceElement | null = null;
  for (const attribute of element.attributes) {
    if (attribute.name === "xlink:href") {
      (reference ??= { localName: element.localName }).xlinkHref = attribute.value;
      continue;
    }
    if (attribute.uri) continue;
    switch (attribute.local) {
      case "href": case "src": case "data": case "poster": case "srcset": case "style":
        (reference ??= { localName: element.localName })[attribute.local] = attribute.value;
    }
  }
  return reference;
}

/**
 * Rewrites the root element of `markup`. Throws on malformed input.
 * The returned facts describe the rewritten document.
 */
export function rewriteXml(markup: string, handlers: XmlStreamHandlers = {}): { xml: string; facts: DocumentFacts } {
  const parser = new SaxesParser({ xmlns: true, position: false, defaultXMLVersion: "1.0", forceXMLVersion: true });
  const facts: DocumentFacts = { rootName: "", ids: [], references: [], styles: [] };
  const stack: OpenElement[] = [];
  const rootPrefixes: PrefixMap = new Map([[XML_NAMESPACE, ["xml"]]]);
  let output = "";
  /** The last open tag still lacks its ">": whether it has content is not known yet. */
  let tagOpen = false;
  /** Depth inside a removed element; nothing is written while above zero. */
  let removed = 0;
  let styleText: string | null = null;

  const closeOpenTag = () => {
    if (tagOpen) {
      output += ">";
      tagOpen = false;
    }
  };

  const writeOpenTag = (element: StreamElement) => {
    const parent = stack[stack.length - 1];
    const parentNamespace = parent?.inheritedNamespace ?? "";
    let prefixes = parent?.prefixes ?? rootPrefixes;
    let localDefault: string | null = null;
    let declared: Map<string, string> | null = null;
    for (const attribute of element.attributes) {
      if (attribute.uri !== XMLNS_NAMESPACE) continue;
      if (attribute.value === "") throw new XmlStreamUnsupported("namespace undeclaration");
      if (attribute.prefix === "") {
        localDefault = attribute.value;
        continue;
      }
      if (attribute.value === XML_NAMESPACE) continue;
      const known = prefixes.get(attribute.value);
      if (known?.includes(attribute.local)) continue;
      if (known) throw new XmlStreamUnsupported("namespace with two prefixes");
      if (!declared) {
        declared = new Map();
        prefixes = new Map(prefixes);
      }
      prefixes.set(attribute.value, [attribute.local]);
      declared.set(attribute.local, attribute.value);
    }

    const namespace = element.namespaceURI;
    let inheritedNamespace = parentNamespace;
    let ignoreDefault = false;
    let qualifiedName = element.localName;
    let injected = "";
    if (namespace === parentNamespace) {
      if (localDefault !== null) ignoreDefault = true;
      if (namespace === XML_NAMESPACE) throw new XmlStreamUnsupported("element in the xml namespace");
    } else {
      const candidate = prefixes.get(namespace)?.[0];
      if (candidate !== undefined) {
        qualifiedName = `${candidate}:${element.localName}`;
        if (localDefault !== null) inheritedNamespace = localDefault;
      } else if (element.prefix || !namespace) {
        throw new XmlStreamUnsupported("element without a declared prefix");
      } else {
        inheritedNamespace = namespace;
        if (localDefault !== namespace) {
          ignoreDefault = true;
          injected = ` xmlns="${escapeAttribute(namespace)}"`;
        }
      }
    }

    let tag = `<${qualifiedName}${injected}`;
    for (const attribute of element.attributes) {
      if (attribute.uri === "") {
        tag += ` ${attribute.local}="${escapeAttribute(attribute.value)}"`;
      } else if (attribute.uri === XMLNS_NAMESPACE) {
        if (attribute.value === XML_NAMESPACE || (attribute.prefix === "" && ignoreDefault)) continue;
        // A declaration an ancestor already made is not repeated.
        if (attribute.prefix !== "" && declared?.get(attribute.local) !== attribute.value) continue;
        tag += ` ${attribute.name}="${escapeAttribute(attribute.value)}"`;
      } else {
        const prefix = prefixes.get(attribute.uri)?.[0];
        if (prefix === undefined) throw new XmlStreamUnsupported("attribute without a declared prefix");
        tag += ` ${prefix}:${attribute.local}="${escapeAttribute(attribute.value)}"`;
      }
    }
    closeOpenTag();
    output += tag;
    tagOpen = true;
    stack.push({ element, qualifiedName, inheritedNamespace, prefixes });
  };

  /** Removed elements still need their open/close events matched. */
  const removedStack: StreamElement[] = [];
  let failure: Error | undefined;

  parser.on("error", (error) => {
    failure ??= error;
    throw error;
  });
  parser.on("doctype", (doctype) => {
    for (const [, name, value] of doctype.matchAll(/<!ENTITY ([^ ]+) "([^"]+)">/g)) {
      if (!(name! in parser.ENTITIES)) parser.ENTITIES[name!] = value!;
    }
  });
  parser.on("opentag", (tag) => {
    const attributes: StreamAttribute[] = [];
    for (const key in tag.attributes) attributes.push(tag.attributes[key] as StreamAttribute);
    const element = new StreamElement(tag.local, tag.prefix, tag.uri, attributes);
    if (element.localName === "template") throw new XmlStreamUnsupported("template element");
    const depth = stack.length + removedStack.length;
    if (removed > 0 || handlers.open?.(element, depth) === "remove") {
      removed += 1;
      removedStack.push(element);
      handlers.opened?.(element, depth, output.length);
      return;
    }
    if (depth === 0) facts.rootName = element.localName;
    writeOpenTag(element);
    handlers.opened?.(element, depth, output.length + 1);
    const id = element.getAttribute("id");
    if (id !== null) facts.ids.push(id);
    const reference = referenceOf(element);
    if (reference) facts.references.push(reference);
    if (element.localName === "style") styleText = "";
  });
  parser.on("closetag", () => {
    const depth = stack.length + removedStack.length - 1;
    if (removed > 0) {
      removed -= 1;
      handlers.closing?.(removedStack.pop()!, depth, output.length);
      return;
    }
    const { element, qualifiedName } = stack.pop()!;
    const html = element.namespaceURI === XHTML_NAMESPACE;
    if (tagOpen && (!html || VOID_ELEMENTS.has(element.localName))) {
      output += html ? " />" : "/>";
      tagOpen = false;
      handlers.closing?.(element, depth, output.length);
    } else {
      closeOpenTag();
      handlers.closing?.(element, depth, output.length);
      output += `</${qualifiedName}>`;
    }
    if (styleText !== null && element.localName === "style") {
      facts.styles.push(styleText);
      styleText = null;
    }
  });
  parser.on("text", (text) => {
    if (stack.length + removedStack.length === 0) return;
    const parent = removed > 0 ? removedStack[removedStack.length - 1]! : stack[stack.length - 1]!.element;
    const replacement = handlers.text?.(text, parent, false);
    if (removed > 0) return;
    closeOpenTag();
    output += replacement ?? escapeText(text);
    if (styleText !== null) styleText += text;
  });
  parser.on("cdata", (text) => {
    const parent = removed > 0 ? removedStack[removedStack.length - 1]! : stack[stack.length - 1]!.element;
    const replacement = handlers.text?.(text, parent, true);
    if (removed > 0) return;
    closeOpenTag();
    output += replacement ?? `<![CDATA[${text}]]>`;
    if (styleText !== null) styleText += text;
  });
  parser.on("comment", (text) => {
    if (stack.length === 0 || removed > 0) return;
    closeOpenTag();
    output += `<!--${text}-->`;
  });
  parser.on("processinginstruction", ({ target, body }) => {
    if (stack.length === 0 || removed > 0) return;
    closeOpenTag();
    output += `<?${target} ${body}?>`;
  });

  parser.write(markup).close();
  if (failure) throw failure;
  return { xml: output, facts };
}

/** A read-only element tree, for small XML files such as the NCX. */
export interface XmlNode {
  localName: string;
  /** By the name written in the file, prefix included. */
  attributes: Map<string, string>;
  children: XmlNode[];
  /** All character data inside, as `textContent`. */
  text: string;
}

/** Parses an XML file into a tree whose root node is the document itself. */
export function parseXmlTree(markup: string, label: string): XmlNode {
  const document: XmlNode = { localName: "", attributes: new Map(), children: [], text: "" };
  const open = [document];
  try {
    rewriteXml(markup, {
      opened: (element) => {
        const node: XmlNode = {
          localName: element.localName,
          attributes: new Map(element.attributes.map((attribute) => [attribute.name, attribute.value])),
          children: [],
          text: "",
        };
        open[open.length - 1]!.children.push(node);
        open.push(node);
      },
      closing: () => {
        const node = open.pop()!;
        open[open.length - 1]!.text += node.text;
      },
      text: (text) => {
        open[open.length - 1]!.text += text;
      },
    });
  } catch (error) {
    throw new Error(`${label} invalido: ${error instanceof Error ? error.message : "erro XML"}`, { cause: error });
  }
  return document;
}

const factsCache = new Map<string, DocumentFacts>();
let cachedCharacters = 0;
const MAX_CACHED_CHARACTERS = 48 * 1024 * 1024;

/**
 * Remembers the facts of a document this module wrote, so later checks of the
 * very same markup (package validation, the finished archive) need no parse.
 */
export function rememberFacts(markup: string, facts: DocumentFacts) {
  if (factsCache.has(markup)) return;
  if (cachedCharacters + markup.length > MAX_CACHED_CHARACTERS) forgetFacts();
  if (markup.length > MAX_CACHED_CHARACTERS) return;
  factsCache.set(markup, facts);
  cachedCharacters += markup.length;
}

/** Releases the remembered documents; called when a conversion ends. */
export function forgetFacts() {
  factsCache.clear();
  cachedCharacters = 0;
}

/** Facts of a well-formed document; null when it is malformed or unsupported. */
export function documentFacts(markup: string): DocumentFacts | null {
  const known = factsCache.get(markup);
  if (known) return known;
  try {
    const { facts } = rewriteXml(markup);
    rememberFacts(markup, facts);
    return facts;
  } catch {
    return null;
  }
}

/** Facts already known for this exact markup, without parsing. */
export function knownFacts(markup: string): DocumentFacts | undefined {
  return factsCache.get(markup);
}
