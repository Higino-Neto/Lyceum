import JSZip from "jszip";
import { attr, children, type XmlParser } from "./xml";

/**
 * Open Packaging Conventions: the zip container, its parts and the
 * relationships between them. The main document is found through
 * `_rels/.rels` (it is not always `word/document.xml`), and every part's
 * relationships are resolved relative to that part.
 */

export interface Relationship {
  id: string;
  type: string;
  /** Zip path for internal targets, raw URL for external ones. */
  target: string;
  external: boolean;
}

export class DocxCorruptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DocxCorruptError";
  }
}

const REL_TYPE_SUFFIX = {
  officeDocument: "/officeDocument",
  styles: "/styles",
  numbering: "/numbering",
  footnotes: "/footnotes",
  endnotes: "/endnotes",
  comments: "/comments",
  theme: "/theme",
  settings: "/settings",
  fontTable: "/fontTable",
  header: "/header",
  footer: "/footer",
  image: "/image",
  hyperlink: "/hyperlink",
  chart: "/chart",
  diagramDrawing: "/diagramDrawing",
  coreProperties: "/core-properties",
  extendedProperties: "/extended-properties",
  thumbnail: "/thumbnail",
  font: "/font",
  oleObject: "/oleObject",
  package: "/package",
} as const;

export type RelationshipKind = keyof typeof REL_TYPE_SUFFIX;

const CONVENTIONAL_PART_NAMES: Partial<Record<RelationshipKind, string>> = {
  styles: "styles.xml",
  numbering: "numbering.xml",
  footnotes: "footnotes.xml",
  endnotes: "endnotes.xml",
  settings: "settings.xml",
  fontTable: "fontTable.xml",
  theme: "theme/theme1.xml",
  comments: "comments.xml",
};

export function isRelationshipOfKind(relationship: Relationship, kind: RelationshipKind) {
  return relationship.type.endsWith(REL_TYPE_SUFFIX[kind]);
}

function dirname(partPath: string) {
  const index = partPath.lastIndexOf("/");
  return index >= 0 ? partPath.slice(0, index) : "";
}

/** Resolves a relationship target against the directory of its source part. */
export function resolvePartPath(sourcePart: string, target: string): string {
  const decoded = (() => {
    try {
      return decodeURIComponent(target);
    } catch {
      return target;
    }
  })().replace(/\\/g, "/");
  const segments = decoded.startsWith("/") ? [] : dirname(sourcePart).split("/").filter(Boolean);
  for (const segment of decoded.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") segments.pop();
    else segments.push(segment);
  }
  return segments.join("/");
}

function relsPathFor(partPath: string) {
  const directory = dirname(partPath);
  const name = partPath.slice(directory ? directory.length + 1 : 0);
  return `${directory ? `${directory}/` : ""}_rels/${name}.rels`;
}

export class OpcPackage {
  private readonly relationshipCache = new Map<string, Map<string, Relationship>>();
  private readonly xmlCache = new Map<string, Document | null>();
  private readonly fileIndex = new Map<string, string>();

  private constructor(readonly zip: JSZip, readonly parseXml: XmlParser) {
    // Zip entry names are case-sensitive but producers are sloppy with case.
    zip.forEach((relativePath) => this.fileIndex.set(relativePath.toLowerCase(), relativePath));
  }

  static async open(bytes: Uint8Array | ArrayBuffer, parseXml: XmlParser): Promise<OpcPackage> {
    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(bytes);
    } catch {
      throw new DocxCorruptError("O arquivo nao e um DOCX valido (zip ilegivel).");
    }
    return new OpcPackage(zip, parseXml);
  }

  private entry(partPath: string) {
    const actual = this.fileIndex.get(partPath.replace(/^\/+/, "").toLowerCase());
    return actual ? this.zip.file(actual) : null;
  }

  has(partPath: string) {
    return Boolean(this.entry(partPath));
  }

  async text(partPath: string): Promise<string | null> {
    const file = this.entry(partPath);
    return file ? file.async("string") : null;
  }

  async bytes(partPath: string): Promise<Uint8Array | null> {
    const file = this.entry(partPath);
    return file ? file.async("uint8array") : null;
  }

  async xml(partPath: string): Promise<Document | null> {
    const key = partPath.toLowerCase();
    if (this.xmlCache.has(key)) return this.xmlCache.get(key) ?? null;
    const source = await this.text(partPath);
    let document: Document | null = null;
    if (source !== null) {
      // A BOM or leading whitespace before the XML declaration breaks strict parsers.
      document = this.parseXml(source.replace(/^\uFEFF/, "").trimStart());
    }
    this.xmlCache.set(key, document);
    return document;
  }

  async relationships(partPath: string): Promise<Map<string, Relationship>> {
    const key = partPath.toLowerCase();
    const cached = this.relationshipCache.get(key);
    if (cached) return cached;
    const relationships = new Map<string, Relationship>();
    const document = await this.xml(relsPathFor(partPath));
    for (const node of children(document?.documentElement, "Relationship")) {
      const id = attr(node, "Id");
      const target = attr(node, "Target");
      const type = attr(node, "Type") ?? "";
      if (!id || target === undefined) continue;
      const external = attr(node, "TargetMode") === "External";
      relationships.set(id, {
        id,
        type,
        external,
        target: external ? target : resolvePartPath(partPath, target),
      });
    }
    this.relationshipCache.set(key, relationships);
    return relationships;
  }

  async relationshipsOfKind(partPath: string, kind: RelationshipKind): Promise<Relationship[]> {
    return [...(await this.relationships(partPath)).values()].filter((relationship) => isRelationshipOfKind(relationship, kind));
  }

  /** The main document part (word/document.xml in practice, but not always). */
  async mainDocumentPath(): Promise<string> {
    const root = await this.relationshipsOfKind("", "officeDocument");
    const candidate = root.find((relationship) => !relationship.external && this.has(relationship.target));
    if (candidate) return candidate.target;
    if (this.has("word/document.xml")) return "word/document.xml";
    // Strict OOXML or odd producers: any part named document*.xml under word/.
    for (const name of this.fileIndex.values()) {
      if (/^word\/document\d*\.xml$/i.test(name)) return name;
    }
    throw new DocxCorruptError("DOCX sem documento principal (word/document.xml).");
  }

  async partOfKind(sourcePart: string, kind: RelationshipKind): Promise<string | null> {
    const found = (await this.relationshipsOfKind(sourcePart, kind)).find((relationship) => !relationship.external);
    if (found && this.has(found.target)) return found.target;
    // Hand-made or damaged files may lack the relationship; Word itself
    // finds these parts at their conventional names.
    const conventional = CONVENTIONAL_PART_NAMES[kind];
    if (!found && conventional) {
      const candidate = resolvePartPath(sourcePart, conventional);
      if (this.has(candidate)) return candidate;
    }
    return null;
  }
}
