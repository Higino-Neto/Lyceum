/**
 * Namespace-agnostic helpers over a DOM `Document`. The DOCX engine runs in
 * the Electron main process (jsdom) and in the mobile WebView (DOMParser), so
 * everything here only relies on the standard DOM API and matches elements by
 * `localName`: prefixes vary between producers (w:, ns0:, none).
 */

export type XmlParser = (xml: string) => Document;

/** A DOMParser-based parser; pass jsdom's `window.DOMParser` on Node. */
export function createXmlParser(DOMParserImpl?: { new (): DOMParser }): XmlParser {
  const Impl = DOMParserImpl ?? (typeof DOMParser !== "undefined" ? DOMParser : undefined);
  if (!Impl) throw new Error("DOCX: nenhum DOMParser disponivel.");
  return (xml) => {
    const document = new Impl().parseFromString(xml, "application/xml");
    const error = document.getElementsByTagName("parsererror")[0];
    if (error && document.documentElement?.localName === "parsererror") {
      throw new Error(`DOCX: XML invalido (${error.textContent?.slice(0, 120) ?? ""})`);
    }
    return document;
  };
}

export function children(element: Element | null | undefined, localName?: string): Element[] {
  if (!element) return [];
  const result: Element[] = [];
  for (let node = element.firstElementChild; node; node = node.nextElementSibling) {
    if (!localName || node.localName === localName) result.push(node);
  }
  return result;
}

export function child(element: Element | null | undefined, localName: string): Element | undefined {
  if (!element) return undefined;
  for (let node = element.firstElementChild; node; node = node.nextElementSibling) {
    if (node.localName === localName) return node;
  }
  return undefined;
}

/** First element found by walking a path of local names. */
export function path(element: Element | null | undefined, ...names: string[]): Element | undefined {
  let current: Element | undefined = element ?? undefined;
  for (const name of names) {
    current = child(current, name);
    if (!current) return undefined;
  }
  return current;
}

export function attr(element: Element | null | undefined, localName: string): string | undefined {
  if (!element) return undefined;
  const attributes = element.attributes;
  for (let index = 0; index < attributes.length; index += 1) {
    const attribute = attributes[index]!;
    if (attribute.localName === localName) return attribute.value;
  }
  return undefined;
}

/** `w:val` of a child, the most common OOXML pattern. */
export function val(element: Element | null | undefined, localName: string): string | undefined {
  return attr(child(element, localName), "val");
}

export function numAttr(element: Element | null | undefined, localName: string): number | undefined {
  const raw = attr(element, localName);
  if (raw === undefined || raw === "") return undefined;
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

/**
 * Walks the subtree in document order. Uses element sibling pointers instead
 * of getElementsByTagName("*"): indexing that live collection is quadratic in
 * jsdom and stalls on large documents.
 */
export function walk(root: Element | Document | null | undefined, visit: (element: Element) => boolean | void): void {
  if (!root) return;
  const start = "documentElement" in root ? (root as Document).documentElement : (root as Element).firstElementChild;
  if (!start) return;
  let node: Element | null = start;
  const stop = "documentElement" in root ? null : (root as Element);
  while (node) {
    if (visit(node) === true) return;
    if (node.firstElementChild) {
      node = node.firstElementChild;
      continue;
    }
    while (node && !node.nextElementSibling) {
      node = node.parentElement;
      if (!node || node === stop) return;
    }
    node = node ? node.nextElementSibling : null;
  }
}

export function descendants(element: Element | Document | null | undefined, localName: string): Element[] {
  const result: Element[] = [];
  walk(element, (node) => {
    if (node.localName === localName) result.push(node);
  });
  return result;
}

export function firstDescendant(element: Element | Document | null | undefined, localName: string): Element | undefined {
  let found: Element | undefined;
  walk(element, (node) => {
    if (node.localName === localName) {
      found = node;
      return true;
    }
    return false;
  });
  return found;
}

/**
 * OOXML on/off properties (`<w:b/>`, `<w:b w:val="0"/>`, `<w:b w:val="false"/>`).
 * Returns undefined when the element is absent so callers can inherit.
 */
export function onOff(element: Element | null | undefined, localName: string): boolean | undefined {
  const node = child(element, localName);
  if (!node) return undefined;
  const value = attr(node, "val");
  return !(value === "0" || value === "false" || value === "off" || value === "none");
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Characters XML 1.0 forbids; Word sometimes stores them inside w:t. */
export function stripInvalidXmlChars(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, "");
}
