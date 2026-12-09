/**
 * Repairs for EPUB content documents and stylesheets before they are written.
 *
 * Real books ship broken internal links, links to anchors that do not exist,
 * images and fonts missing from the archive and duplicate ids. None of that
 * should abort a conversion: each problem is fixed in the smallest way that
 * keeps the text (unwrap the link, drop the fragment, drop the missing image
 * or font rule, rename the duplicate id) and reported as a warning.
 */
import { parseXmlDocument, serializeXhtmlDocument } from "../dom/sharedDom";
import { dirname, resolveZipPath, splitHref } from "./resourceGraph";

export interface RepairTargets {
  /** Lower-cased archive paths of every file that will be written. */
  files: Set<string>;
  /** Ids per lower-cased archive path of each content document. */
  idsByFile: Map<string, Set<string>>;
}

const ID_ATTRIBUTE = /\sid\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const REFERENCE_ATTRIBUTE = /\s(?:href|src|data|poster|xlink:href|srcset)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

export function isExternalReference(href: string) {
  return !href || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(href);
}

function decodeEntities(value: string) {
  return value.replace(/&amp;/g, "&").replace(/&quot;/g, "\"").replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
}

/** Ids declared in a serialized document (cheap scan, no parse). */
export function collectIds(markup: string): Set<string> {
  const ids = new Set<string>();
  for (const match of markup.matchAll(ID_ATTRIBUTE)) ids.add(decodeEntities(match[1] ?? match[2] ?? ""));
  return ids;
}

function decodeFragment(fragment: string) {
  try {
    return decodeURIComponent(fragment);
  } catch {
    return fragment;
  }
}

type ReferenceState = "ok" | "missing-file" | "missing-anchor";

function referenceState(href: string, fromPath: string, targets: RepairTargets): { state: ReferenceState; targetPath: string } {
  const { pathname, suffix } = splitHref(href);
  const targetPath = pathname ? resolveZipPath(dirname(fromPath), pathname) : fromPath;
  if (pathname && !targets.files.has(targetPath.toLowerCase())) return { state: "missing-file", targetPath };
  const fragment = suffix.startsWith("#") ? suffix.slice(1).split("?", 1)[0]! : "";
  if (!fragment) return { state: "ok", targetPath };
  const ids = targets.idsByFile.get(targetPath.toLowerCase());
  if (ids && !ids.has(decodeFragment(fragment)) && !ids.has(fragment)) return { state: "missing-anchor", targetPath };
  return { state: "ok", targetPath };
}

/** True when a serialized document needs the DOM repair pass. */
export function documentNeedsRepair(markup: string, documentPath: string, targets: RepairTargets): boolean {
  const seen = new Set<string>();
  for (const match of markup.matchAll(ID_ATTRIBUTE)) {
    const id = decodeEntities(match[1] ?? match[2] ?? "");
    if (seen.has(id)) return true;
    seen.add(id);
  }
  for (const match of markup.matchAll(REFERENCE_ATTRIBUTE)) {
    const raw = decodeEntities(match[1] ?? match[2] ?? "");
    const values = match[0].trimStart().startsWith("srcset") ? raw.split(",").map((part) => part.trim().split(/\s+/)[0] ?? "") : [raw];
    for (const value of values) {
      if (!value || isExternalReference(value) || value.startsWith("#") && !value.slice(1)) continue;
      if (referenceState(value, documentPath, targets).state !== "ok") return true;
    }
  }
  return false;
}

function unwrap(element: Element) {
  const parent = element.parentNode;
  if (!parent) return;
  while (element.firstChild) parent.insertBefore(element.firstChild, element);
  parent.removeChild(element);
}

const XLINK_NS = "http://www.w3.org/1999/xlink";

/**
 * Fixes one serialized XHTML document. Returns the repaired markup and a
 * warning per kind of repair (counted, so a book with 10,000 broken links
 * produces a few readable lines, not 10,000).
 */
export function repairContentDocument(markup: string, documentPath: string, targets: RepairTargets): { markup: string; warnings: string[] } {
  const document = parseXmlDocument(markup);
  const counts = new Map<string, number>();
  const note = (kind: string) => counts.set(kind, (counts.get(kind) ?? 0) + 1);

  // Duplicate ids: the first keeps the id, later ones get a unique suffix.
  const seen = new Set<string>();
  const all = document.querySelectorAll("[id]");
  for (let index = 0; index < all.length; index += 1) {
    const element = all[index]!;
    const id = element.getAttribute("id") ?? "";
    if (!seen.has(id)) {
      seen.add(id);
      continue;
    }
    let candidate = `${id}-${2}`;
    for (let suffix = 3; seen.has(candidate); suffix += 1) candidate = `${id}-${suffix}`;
    element.setAttribute("id", candidate);
    seen.add(candidate);
    note("duplicate id renamed");
  }
  const ownIds = targets.idsByFile.get(documentPath.toLowerCase());
  if (ownIds) for (const id of seen) ownIds.add(id);

  const removals: Element[] = [];
  const unwraps: Element[] = [];
  const withReferences = document.querySelectorAll("[href],[src],[data],[poster],[srcset]");
  for (let index = 0; index < withReferences.length; index += 1) {
    const element = withReferences[index]!;
    const tag = element.localName.toLowerCase();
    for (const name of ["href", "src", "data", "poster"]) {
      const value = element.getAttribute(name);
      if (!value || isExternalReference(value)) continue;
      const { state, targetPath } = referenceState(value, documentPath, targets);
      if (state === "ok") continue;
      if (tag === "a" || tag === "area") {
        if (state === "missing-anchor" && targetPath.toLowerCase() !== documentPath.toLowerCase()) {
          element.setAttribute("href", splitHref(value).pathname);
          note("link to a missing anchor pointed at its document");
        } else if (element.hasAttribute("id") || element.hasAttribute("name")) {
          element.removeAttribute("href");
          note(state === "missing-file" ? "link to a missing file removed" : "link to a missing anchor removed");
        } else {
          unwraps.push(element);
          note(state === "missing-file" ? "link to a missing file removed" : "link to a missing anchor removed");
        }
      } else if (state === "missing-anchor") {
        element.setAttribute(name, splitHref(value).pathname || value.split("#")[0]!);
      } else if (tag === "link") {
        removals.push(element);
        note("missing stylesheet link removed");
      } else if (tag === "img" || tag === "image" || tag === "source" || tag === "track" || tag === "audio" || tag === "video" || tag === "embed" || tag === "object") {
        const alt = tag === "img" ? element.getAttribute("alt")?.trim() : "";
        if (alt) element.replaceWith(document.createTextNode(alt));
        else removals.push(element);
        note("missing image or media removed");
      } else {
        element.removeAttribute(name);
        note("reference to a missing file removed");
      }
    }
    const srcset = element.getAttribute("srcset");
    if (srcset) {
      const kept = srcset.split(",").map((part) => part.trim()).filter((part) => {
        const url = part.split(/\s+/)[0] ?? "";
        return url && (isExternalReference(url) || referenceState(url, documentPath, targets).state === "ok");
      });
      if (kept.length !== srcset.split(",").length) {
        if (kept.length) element.setAttribute("srcset", kept.join(", "));
        else element.removeAttribute("srcset");
        note("missing srcset candidate removed");
      }
    }
  }
  // SVG <image xlink:href> is namespaced; querySelector("[href]") misses it.
  const svgImages = document.getElementsByTagNameNS("http://www.w3.org/2000/svg", "image");
  for (let index = 0; index < svgImages.length; index += 1) {
    const image = svgImages[index]!;
    const value = image.getAttributeNS(XLINK_NS, "href");
    if (!value || isExternalReference(value)) continue;
    if (referenceState(value, documentPath, targets).state === "missing-file") {
      removals.push(image);
      note("missing image or media removed");
    }
  }
  for (const element of unwraps) unwrap(element);
  for (const element of removals) element.remove();

  const warnings = [...counts].map(([kind, count]) => `Repaired ${documentPath}: ${kind}${count > 1 ? ` (${count}×)` : ""}.`);
  if (!counts.size) return { markup, warnings };
  return { markup: serializeXhtmlDocument(document), warnings };
}

const CSS_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)/gi;

function cssUrlMissing(url: string, cssPath: string, files: Set<string>) {
  if (!url || isExternalReference(url) || url.startsWith("data:") || url.startsWith("#")) return false;
  const target = resolveZipPath(dirname(cssPath), splitHref(url).pathname);
  return Boolean(target) && !files.has(target.toLowerCase());
}

/**
 * Drops CSS that points at files missing from the archive: an @font-face
 * whose sources are all missing goes entirely; other declarations with a
 * missing url() are removed. Everything else is kept byte for byte.
 */
export function repairStylesheet(css: string, cssPath: string, files: Set<string>): { css: string; warnings: string[] } {
  let removedFaces = 0;
  let removedDeclarations = 0;
  let output = css.replace(/@font-face\s*\{[^}]*\}/gi, (rule) => {
    const urls = [...rule.matchAll(CSS_URL)].map((match) => match[1] ?? match[2] ?? match[3] ?? "");
    if (urls.length && urls.every((url) => cssUrlMissing(url, cssPath, files))) {
      removedFaces += 1;
      return "";
    }
    return rule;
  });
  output = output.replace(/([{;]\s*)([-a-zA-Z]+\s*:[^;{}]*url\([^;{}]*)(;?)/g, (whole, lead: string, declaration: string) => {
    const urls = [...declaration.matchAll(CSS_URL)].map((match) => match[1] ?? match[2] ?? match[3] ?? "");
    if (urls.some((url) => cssUrlMissing(url, cssPath, files))) {
      removedDeclarations += 1;
      return lead;
    }
    return whole;
  });
  const warnings: string[] = [];
  if (removedFaces) warnings.push(`Repaired ${cssPath}: ${removedFaces} @font-face rule(s) for missing fonts removed.`);
  if (removedDeclarations) warnings.push(`Repaired ${cssPath}: ${removedDeclarations} declaration(s) pointing at missing files removed.`);
  return { css: output, warnings };
}
