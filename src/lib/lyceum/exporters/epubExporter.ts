import fs from "node:fs";
import path from "node:path";
import { renderDefaultCss } from "../../pdf-to-epub/html";
import { mergeDefinedBookMetadata } from "../schema/manifest";
import type {
  ExportInput,
  ExportResult,
  LyceumBookMetadata,
  LyceumMetadataEntry,
  LyceumPackage,
  LyceumExporter,
  LyceumTextualChapter,
  LyceumTextualResource,
  LyceumTocItem,
} from "../schema/types";
import { escapeXml, isPlaceholderTitle } from "../textual";
import { textualRelativePath, textualResourcePath } from "../package/paths";
import { writeZip, type ZipWriteEntry } from "../package/zipArchive";
import { knownFacts } from "../dom/xmlStream";
import { countBodyWords, sanitizeHtmlDocument } from "../epub/htmlSanitizer";
import { collectIds, documentNeedsRepair, repairContentDocument, repairStylesheet, type RepairTargets } from "../epub/repair";
import { validateEpubBuffer } from "../epub/epubValidator";
import {
  LEGACY_AUTHOR_SORT_META,
  LEGACY_RATING_META,
  LEGACY_SERIES_INDEX_META,
  LEGACY_SERIES_META,
  LEGACY_TIMESTAMP_META,
  LEGACY_TITLE_SORT_META,
  isLegacyMetaName,
} from "../metadata/interopKeys";
import { sniffImage } from "../docx/media";

interface TocNode {
  item: LyceumTocItem;
  children: TocNode[];
  level: number;
}

interface EpubResourceFile extends LyceumTextualResource {
  data: Uint8Array | Buffer;
}

const XHTML_MEDIA_TYPE = "application/xhtml+xml";

function normalizeIdentifier(value: string) {
  return value || `urn:uuid:${globalThis.crypto?.randomUUID?.() || Date.now().toString(36)}`;
}

function renderContainerXml() {
  return `<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml" />
  </rootfiles>
</container>`;
}

function safeManifestId(value: string, fallback: string, used: Set<string>) {
  const base = value
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "-")
    .replace(/^-+|-+$/g, "")
    || fallback;
  let id = base;
  let index = 2;

  while (used.has(id)) {
    id = `${base}-${index}`;
    index += 1;
  }

  used.add(id);
  return id;
}

function chapterExportHref(pkg: LyceumPackage, chapter: LyceumTextualChapter, index: number) {
  const fallback = `text/chapter-${String(index + 1).padStart(3, "0")}.xhtml`;
  const href = textualRelativePath(chapter.href, fallback);

  if (pkg.manifest.sourceFormat !== "epub" && !href.includes("/")) {
    return `text/${href}`;
  }

  return href;
}

function ensureExportableXhtml(chapter: LyceumTextualChapter, metadata: LyceumBookMetadata) {
  // Straight from the sanitizer: a second pass would change nothing.
  if (knownFacts(chapter.xhtml)?.sanitized) return chapter.xhtml;
  const title = isPlaceholderTitle(chapter.title) ? metadata.title : chapter.title;
  return sanitizeHtmlDocument(chapter.xhtml.trim(), title).xhtml;
}

function tocItems(pkg: LyceumPackage, chapterHrefs: Map<string, string>) {
  if (pkg.textual?.toc.length) {
    return pkg.textual.toc.map((item) => {
      const [hrefWithoutFragment, fragment] = item.href.split("#");
      const exportHref = chapterHrefs.get(hrefWithoutFragment.toLowerCase()) || hrefWithoutFragment;
      return {
        ...item,
        href: fragment ? `${exportHref}#${fragment}` : exportHref,
      };
    });
  }

  return (pkg.textual?.chapters || []).map((chapter, index) => ({
    id: chapter.id,
    href: chapterExportHref(pkg, chapter, index),
    title: chapter.title,
    level: 1,
  }));
}

function buildTocTree(items: LyceumTocItem[]) {
  const root: TocNode = {
    item: { id: "root", href: "", title: "", level: 0 },
    children: [],
    level: 0,
  };
  const stack = [root];

  for (const item of items) {
    const level = Math.max(1, Math.floor(item.level || 1));
    const node: TocNode = { item: { ...item, level }, children: [], level };
    while (stack.length > 1 && stack[stack.length - 1].level >= level) {
      stack.pop();
    }
    stack[stack.length - 1].children.push(node);
    stack.push(node);
  }

  return root.children;
}

function renderTocNodes(nodes: TocNode[], depth = 2): string {
  const indent = "  ".repeat(depth);
  return nodes
    .map((node) => {
      const children = node.children.length
        ? `\n${indent}  <ol>\n${renderTocNodes(node.children, depth + 2)}\n${indent}  </ol>\n${indent}`
        : "";
      return `${indent}<li><a href="${escapeXml(node.item.href)}">${escapeXml(node.item.title)}</a>${children}</li>`;
    })
    .join("\n");
}

function renderToc(metadata: LyceumBookMetadata, items: LyceumTocItem[], nonLinear: Array<{ href: string; title: string; type: string }> = []) {
  const nodes = buildTocTree(items);
  // Non-linear documents (cover, title page) must be reachable by a link;
  // the landmarks nav provides it without adding them to the reading order.
  const landmarks = nonLinear.length
    ? `
  <nav epub:type="landmarks" id="landmarks" hidden="">
    <ol>
${nonLinear.map((entry) => `      <li><a epub:type="${escapeXml(entry.type)}" href="${escapeXml(entry.href)}">${escapeXml(entry.title)}</a></li>`).join("\n")}
    </ol>
  </nav>`
    : "";
  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${escapeXml(metadata.language || "und")}">
<head>
  <meta charset="utf-8" />
  <title>Sumario</title>
</head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>Sumario</h1>
    <ol>
${renderTocNodes(nodes, 3)}
    </ol>
  </nav>${landmarks}
</body>
</html>`;
}

/**
 * Manifest properties EPUB 3 requires for a content document's features
 * (svg, mathml, remote-resources), merged with the ones it already had.
 * `scripted` never applies: scripts are removed on import.
 */
export function contentDocumentProperties(xhtml: string, existing?: string) {
  const properties = new Set((existing || "").split(/\s+/).filter((property) => property && property !== "scripted"));
  for (const computed of ["svg", "mathml", "remote-resources"]) properties.delete(computed);
  if (/<(?:svg:)?svg\b/i.test(xhtml)) properties.add("svg");
  if (/<(?:m:|mml:)?math\b/i.test(xhtml)) properties.add("mathml");
  if (/<(?:img|audio|video|source|track|embed|object|image)\b[^>]*\s(?:src|data|xlink:href|href)\s*=\s*["']https?:/i.test(xhtml)) properties.add("remote-resources");
  return properties.size ? [...properties].join(" ") : undefined;
}

/** The manifest item properties EPUB 3 defines; anything else is dropped. */
const MANIFEST_PROPERTIES = new Set(["cover-image", "mathml", "nav", "remote-resources", "scripted", "svg", "switch"]);

/** Primary identifier value, the one renderOpf marks as unique-identifier. */
function primaryIdentifier(metadata: LyceumBookMetadata) {
  const identifiers = metadata.identifiers?.filter((entry) => entry.value) ?? [];
  if (!identifiers.length) return metadata.identifier || "";
  return (identifiers.find((entry) => entry.value === metadata.identifier) ?? identifiers[0]!).value;
}

function relativeHref(fromFile: string, target: string) {
  const from = fromFile.split("/").slice(0, -1);
  const to = target.split("/");
  let common = 0;
  while (common < from.length && common < to.length - 1 && from[common] === to[common]) common += 1;
  return [...from.slice(common).map(() => ".."), ...to.slice(common)].join("/");
}

/**
 * EPUB 2 NCX regenerated from the exported table of contents. A copied NCX
 * keeps the source's identifier, targets and play order, which no longer
 * match the rewritten book.
 */
function renderNcx(metadata: LyceumBookMetadata, items: LyceumTocItem[], ncxHref: string) {
  const playOrders = new Map<string, number>();
  let navIndex = 0;
  const depthOf = (nodes: TocNode[]): number => nodes.reduce((max, node) => Math.max(max, 1 + depthOf(node.children)), 0);
  const render = (nodes: TocNode[], depth: number): string => nodes.map((node) => {
    const target = relativeHref(ncxHref, node.item.href);
    let order = playOrders.get(target);
    if (order === undefined) {
      order = playOrders.size + 1;
      playOrders.set(target, order);
    }
    navIndex += 1;
    const id = `navpoint-${navIndex}`;
    const indent = "  ".repeat(depth);
    const children = node.children.length ? `\n${render(node.children, depth + 1)}\n${indent}` : "";
    return `${indent}<navPoint id="${id}" playOrder="${order}"><navLabel><text>${escapeXml(node.item.title || id)}</text></navLabel><content src="${escapeXml(target)}"/>${children}</navPoint>`;
  }).join("\n");
  const tree = buildTocTree(items);
  const navMap = render(tree, 2);
  return `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="${escapeXml(primaryIdentifier(metadata))}"/>
    <meta name="dtb:depth" content="${Math.max(1, depthOf(tree))}"/>
    <meta name="dtb:totalPageCount" content="0"/>
    <meta name="dtb:maxPageNumber" content="0"/>
  </head>
  <docTitle><text>${escapeXml(metadata.title || "")}</text></docTitle>
  <navMap>
${navMap}
  </navMap>
</ncx>`;
}

/** Prefixes EPUB 3 reserves (usable in properties without a declaration). */
const RESERVED_PREFIXES = new Set(["a11y", "dcterms", "marc", "media", "onix", "rendition", "schema", "xsd", "msv", "prism"]);
/** Unprefixed properties of the default meta vocabulary. */
const DEFAULT_META_PROPERTIES = new Set(["alternate-script", "authority", "display-seq", "file-as", "group-position", "identifier-type", "meta-auth", "role", "source-of", "term", "title-type"]);

/**
 * Re-emits source metadata safely: properties from the default vocabulary or
 * a reserved prefix stay `<meta property>`, anything else (undeclared
 * prefixes, OPF 2 names) becomes an OPF 2 `<meta name content>` entry,
 * which EPUB 3 still accepts.
 */
function renderCustomMeta(property: string, value: string) {
  const prefix = property.includes(":") ? property.split(":", 1)[0]!.toLowerCase() : "";
  const valid = prefix ? RESERVED_PREFIXES.has(prefix) : DEFAULT_META_PROPERTIES.has(property);
  return valid
    ? `    <meta property="${escapeXml(property)}">${escapeXml(value)}</meta>`
    : `    <meta name="${escapeXml(property)}" content="${escapeXml(value)}" />`;
}

/** Properties this exporter writes itself from structured metadata. */
const REGENERATED_META = new Set(["cover", "dcterms:modified", "modified", "belongs-to-collection", "collection-type", "group-position", "generator"]);

function splitAuthorNames(value: string | undefined): string[] {
  return (value || "").split(/\s*(?:&|;)\s*/).map((name) => name.trim()).filter(Boolean);
}

/** Adds ISBN/ASIN identifiers carried as plain fields when no identifier holds them yet. */
function withBookNumberIdentifiers(identifiers: LyceumMetadataEntry[], metadata: LyceumBookMetadata): LyceumMetadataEntry[] {
  const result = identifiers.filter((entry) => entry.value);
  const has = (pattern: (value: string) => boolean) => result.some((entry) => pattern(entry.value));
  const isbn = metadata.isbn?.replace(/[^0-9Xx]/g, "");
  if (isbn && !has((value) => value.replace(/[^0-9Xx]/g, "").endsWith(isbn))) {
    result.push({ value: `urn:isbn:${isbn}`, id: "lyceum-isbn" });
  }
  const asin = metadata.asin?.trim();
  if (asin && !has((value) => value.toLowerCase().endsWith(asin.toLowerCase()))) {
    result.push({ value: `amazon:${asin}`, id: "lyceum-asin" });
  }
  return result.length ? result : identifiers;
}

/**
 * Series, sort keys and rating: the legacy `<meta name>` entries most readers
 * and managers look for, plus EPUB 3 collection metadata for the series.
 */
function renderSeriesAndSortMeta(metadata: LyceumBookMetadata, reserveId: (candidate: string) => string): string[] {
  const lines: string[] = [];
  const meta = (name: string, value: string | number | undefined) => {
    if (value === undefined || value === null || String(value).trim() === "") return;
    lines.push(`    <meta name="${escapeXml(name)}" content="${escapeXml(String(value).trim())}" />`);
  };
  const series = metadata.series?.trim();
  if (series) {
    const index = metadata.seriesIndex?.trim() || metadata.groupPosition?.trim();
    meta(LEGACY_SERIES_META, series);
    meta(LEGACY_SERIES_INDEX_META, index || "1");
    const id = reserveId("lyceum-series");
    lines.push(`    <meta property="belongs-to-collection" id="${escapeXml(id)}">${escapeXml(series)}</meta>`);
    lines.push(`    <meta refines="#${escapeXml(id)}" property="collection-type">series</meta>`);
    if (index) lines.push(`    <meta refines="#${escapeXml(id)}" property="group-position">${escapeXml(index)}</meta>`);
  }
  meta(LEGACY_AUTHOR_SORT_META, metadata.authorSort);
  meta(LEGACY_TITLE_SORT_META, metadata.titleSort);
  if (typeof metadata.rating === "number" && Number.isFinite(metadata.rating) && metadata.rating > 0) {
    meta(LEGACY_RATING_META, Math.max(0, Math.min(10, metadata.rating)));
  }
  if (metadata.timestamp && !Number.isNaN(Date.parse(metadata.timestamp))) meta(LEGACY_TIMESTAMP_META, metadata.timestamp);
  return lines;
}

function renderOpf(args: {
  metadata: LyceumBookMetadata;
  chapters: Array<{ id: string; href: string; mediaType?: string; properties?: string }>;
  resources: EpubResourceFile[];
  defaultCss: boolean;
}) {
  const opfProperties = (properties?: string) => (properties || "")
    .split(/\s+/)
    .filter((property) => MANIFEST_PROPERTIES.has(property))
    .join(" ");
  const modified = args.metadata.timestamp && !Number.isNaN(Date.parse(args.metadata.timestamp))
    ? new Date(args.metadata.timestamp).toISOString().replace(/\.\d{3}Z$/, "Z")
    : new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const metadataIds = new Set<string>();
  const reserveMetadataId = (candidate: string) => {
    const base = candidate.replace(/[^a-zA-Z0-9_.-]/g, "-") || "metadata";
    let id = base;
    let suffix = 2;
    while (metadataIds.has(id)) id = `${base}-${suffix++}`;
    metadataIds.add(id);
    return id;
  };
  const renderEntries = (tag: string, entries: LyceumMetadataEntry[], prefix: string) => {
    const refinements: string[] = [];
    const values = entries.map((entry, index) => {
      const id = reserveMetadataId(entry.id || `${prefix}-${index + 1}`);
      const language = entry.language ? ` xml:lang="${escapeXml(entry.language)}"` : "";
      const mergedRefinements = { ...(entry.refinements || {}) };
      if (entry.fileAs && !mergedRefinements["file-as"]) mergedRefinements["file-as"] = [entry.fileAs];
      if (entry.role && !mergedRefinements.role) mergedRefinements.role = [entry.role];
      if (entry.scheme && !mergedRefinements["identifier-type"]) mergedRefinements["identifier-type"] = [entry.scheme];
      for (const [property, propertyValues] of Object.entries(mergedRefinements)) {
        for (const value of propertyValues) refinements.push(`    <meta refines="#${escapeXml(id)}" property="${escapeXml(property)}">${escapeXml(value)}</meta>`);
      }
      return `    <dc:${tag} id="${escapeXml(id)}"${language}>${escapeXml(entry.value)}</dc:${tag}>`;
    });
    return [...values, ...refinements].join("\n");
  };
  const baseIdentifiers: LyceumMetadataEntry[] = args.metadata.identifiers?.length
    ? args.metadata.identifiers
    : [{ value: normalizeIdentifier(args.metadata.identifier || ""), id: "bookid" }];
  const identifiers = withBookNumberIdentifiers(baseIdentifiers, args.metadata);
  const primaryIdentifierIndex = Math.max(0, identifiers.findIndex((entry) => entry.value === args.metadata.identifier));
  const normalizedIdentifiers = identifiers.map((entry, index) => ({
    ...entry,
    id: index === primaryIdentifierIndex ? "bookid" : entry.id || `identifier-${index + 1}`,
  }));
  const titles = args.metadata.titles?.length ? args.metadata.titles : [{ value: args.metadata.title, id: "title-1" }];
  const creators = args.metadata.creators?.length
    ? args.metadata.creators
    : splitAuthorNames(args.metadata.author).map((value, index) => ({
        value,
        id: `creator-${index + 1}`,
        role: "aut",
        fileAs: index === 0 ? args.metadata.authorSort : undefined,
      }));
  const contributors = args.metadata.contributors?.length
    ? args.metadata.contributors
    : args.metadata.contributor ? [{ value: args.metadata.contributor, id: "contributor-1" }] : [];
  const subjects = args.metadata.subjects?.length
    ? args.metadata.subjects
    : (Array.isArray(args.metadata.subject) ? args.metadata.subject : args.metadata.subject ? [args.metadata.subject] : []).map((value) => ({ value }));
  // EPUB 3 allows a single dc:date (the publication date).
  const dates = (args.metadata.dates?.length
    ? args.metadata.dates
    : args.metadata.publishDate ? [{ value: args.metadata.publishDate }] : []).slice(0, 1);
  const customMetadata = [
    ...Object.entries(args.metadata.customMetadata || {})
      .filter(([property]) => !REGENERATED_META.has(property.toLowerCase()) && !isLegacyMetaName(property))
      .flatMap(([property, values]) => values.map((value) => renderCustomMeta(property, value))),
    ...renderSeriesAndSortMeta(args.metadata, reserveMetadataId),
  ].join("\n");
  const manifestChapters = args.chapters
    .map((chapter) => {
      const normalizedProperties = opfProperties(chapter.properties);
      const properties = normalizedProperties ? ` properties="${escapeXml(normalizedProperties)}"` : "";
      return `    <item id="${escapeXml(chapter.id)}" href="${escapeXml(chapter.href)}" media-type="${escapeXml(chapter.mediaType || XHTML_MEDIA_TYPE)}"${properties} />`;
    })
    .join("\n");
  const manifestResources = args.resources
    .map((resource) => {
      const normalizedProperties = opfProperties(resource.properties);
      const properties = normalizedProperties ? ` properties="${escapeXml(normalizedProperties)}"` : "";
      const fallback = resource.fallback ? ` fallback="${escapeXml(resource.fallback)}"` : "";
      return `    <item id="${escapeXml(resource.id)}" href="${escapeXml(resource.href)}" media-type="${escapeXml(resource.mediaType)}"${properties}${fallback} />`;
    })
    .join("\n");
  const coverResource = args.resources.find((resource) => resource.properties?.split(/\s+/).includes("cover-image"));
  const coverMeta = coverResource
    ? `    <meta name="cover" content="${escapeXml(coverResource.id)}" />`
    : "";
  const defaultCss = args.defaultCss
    ? `    <item id="lyceum-css" href="styles/book.css" media-type="text/css" />`
    : "";
  const spine = [
    ...args.chapters.map((chapter) => `    <itemref idref="${escapeXml(chapter.id)}" />`),
    ...args.resources.filter((resource) => resource.linear === false).map((resource) => `    <itemref idref="${escapeXml(resource.id)}" linear="no" />`),
  ].join("\n");

  // A copied EPUB 2 NCX must be named by the spine, or it is an orphan.
  const ncx = args.resources.find((resource) => resource.mediaType === "application/x-dtbncx+xml");
  const spineToc = (ncx ? ` toc="${escapeXml(ncx.id)}"` : "")
    + (args.metadata.pageProgressionDirection ? ` page-progression-direction="${args.metadata.pageProgressionDirection}"` : "");

  return `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
${renderEntries("identifier", normalizedIdentifiers, "identifier")}
${renderEntries("title", titles, "title")}
    <dc:language>${escapeXml(args.metadata.language || "und")}</dc:language>
${renderEntries("creator", creators, "creator")}
${renderEntries("contributor", contributors, "contributor")}
${renderEntries("subject", subjects, "subject")}
${renderEntries("date", dates, "date")}
    ${args.metadata.publisher ? `<dc:publisher>${escapeXml(args.metadata.publisher)}</dc:publisher>` : ""}
    ${args.metadata.description ? `<dc:description>${escapeXml(args.metadata.description)}</dc:description>` : ""}
    ${args.metadata.rights ? `<dc:rights>${escapeXml(args.metadata.rights)}</dc:rights>` : ""}
${customMetadata}
    <meta property="dcterms:modified">${escapeXml(modified)}</meta>
    <meta name="generator" content="Lyceum" />
${coverMeta}
  </metadata>
  <manifest>
    <item id="nav" href="toc.xhtml" media-type="application/xhtml+xml" properties="nav" />
${defaultCss}
${manifestChapters}
${manifestResources}
  </manifest>
  <spine${spineToc}>
${spine}
  </spine>
</package>`;
}

function resourceData(resource: LyceumTextualResource, pkg: LyceumPackage) {
  if (resource.data instanceof ArrayBuffer) return Buffer.from(resource.data);
  if (resource.data) return Buffer.from(resource.data.buffer, resource.data.byteOffset, resource.data.byteLength);
  return fs.readFileSync(textualResourcePath(pkg.rootPath, resource.href));
}

function loadResources(pkg: LyceumPackage, warnings: string[], usedIds: Set<string>) {
  const resources: EpubResourceFile[] = [];
  const sourceResources = pkg.textual?.resources || [];
  const exportedIds = new Map<string, string>();

  sourceResources.forEach((resource, index) => {
    exportedIds.set(resource.id, safeManifestId(resource.id || "", `resource-${index + 1}`, usedIds));
  });

  for (const [index, resource] of sourceResources.entries()) {
    try {
      const href = textualRelativePath(resource.href, `resources/resource-${index + 1}`);
      resources.push({
        ...resource,
        id: exportedIds.get(resource.id) || `resource-${index + 1}`,
        fallback: resource.fallback ? exportedIds.get(resource.fallback) : undefined,
        href,
        data: resourceData(resource, pkg),
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      warnings.push(`Recurso ignorado no EPUB (${resource.href}): ${detail}`);
    }
  }

  return resources;
}

async function createEpubArchive(
  pkg: LyceumPackage,
  metadataOverrides?: Partial<LyceumBookMetadata>,
  conversionOptions?: ExportInput["conversionOptions"],
) {
  if (!pkg.textual) {
    throw new Error("O pacote .lyceum nao possui conteudo textual exportavel para EPUB.");
  }

  const merged = mergeDefinedBookMetadata(pkg.metadata, metadataOverrides);
  // Fix the identifier once so the OPF and the NCX agree on it.
  const metadata = merged.identifiers?.some((entry) => entry.value) || merged.identifier
    ? merged
    : { ...merged, identifier: normalizeIdentifier("") };
  const files: ZipWriteEntry[] = [];
  const addFile = (name: string, data: string | Uint8Array, store = false) => files.push({ name, data, store });
  const warnings: string[] = [];
  const usedIds = new Set(["nav", "lyceum-css"]);
  const chapterHrefs = new Map<string, string>();
  const chapters = pkg.textual.chapters.map((chapter, index) => {
    const href = chapterExportHref(pkg, chapter, index);
    chapterHrefs.set(chapter.href.toLowerCase(), href);
    return {
      id: safeManifestId(chapter.id, `chapter-${index + 1}`, usedIds),
      href,
      mediaType: chapter.mediaType || XHTML_MEDIA_TYPE,
      properties: chapter.properties,
      xhtml: ensureExportableXhtml(chapter, metadata),
    };
  });
  const resources = loadResources(pkg, warnings, usedIds);
  const hasCssResource = resources.some((resource) => resource.mediaType === "text/css");

  // Repairs instead of aborts: everything that will exist in the archive is
  // known now, so broken references can be fixed before writing.
  const targets: RepairTargets = {
    files: new Set([
      "oebps/toc.xhtml",
      ...(hasCssResource ? [] : ["oebps/styles/book.css"]),
      ...chapters.map((chapter) => `oebps/${chapter.href}`.toLowerCase()),
      ...resources.map((resource) => `oebps/${resource.href}`.toLowerCase()),
    ]),
    idsByFile: new Map(chapters.map((chapter) => [`oebps/${chapter.href}`.toLowerCase(), collectIds(chapter.xhtml)])),
  };
  for (const chapter of chapters) {
    const documentPath = `OEBPS/${chapter.href}`;
    if (!documentNeedsRepair(chapter.xhtml, documentPath, targets)) continue;
    const repaired = repairContentDocument(chapter.xhtml, documentPath, targets);
    chapter.xhtml = repaired.markup;
    warnings.push(...repaired.warnings);
  }
  for (const resource of resources) {
    if (resource.mediaType !== "text/css") continue;
    const cssPath = `OEBPS/${resource.href}`;
    const repaired = repairStylesheet(Buffer.from(resource.data).toString("utf8"), cssPath, targets.files);
    if (repaired.warnings.length) {
      resource.data = Buffer.from(repaired.css, "utf8");
      warnings.push(...repaired.warnings);
    }
  }
  for (const chapter of chapters) chapter.properties = contentDocumentProperties(chapter.xhtml, chapter.properties);
  for (const resource of resources) {
    if (resource.mediaType === XHTML_MEDIA_TYPE) resource.properties = contentDocumentProperties(Buffer.from(resource.data).toString("utf8"), resource.properties);
    // An image declared with the wrong type (a PNG named .jpg) is
    // declared by what its bytes are.
    if (resource.mediaType.startsWith("image/") && resource.data) {
      const sniffed = sniffImage(resource.data);
      if (sniffed && sniffed.displayable && sniffed.mediaType !== resource.mediaType && sniffed.mediaType !== "image/bmp") {
        warnings.push(`${resource.href}: declared ${resource.mediaType}, content is ${sniffed.mediaType}; manifest corrected.`);
        resource.mediaType = sniffed.mediaType;
      }
    }
  }

  const toc = (conversionOptions?.generateIndex === false ? [] : tocItems(pkg, chapterHrefs))
    .filter((item) => targets.files.has(`oebps/${item.href.split("#")[0]}`.toLowerCase()))
    .map((item) => {
      const [file, fragment] = item.href.split("#");
      const ids = targets.idsByFile.get(`oebps/${file}`.toLowerCase());
      return fragment && ids && !ids.has(decodeURIComponent(fragment)) && !ids.has(fragment) ? { ...item, href: file! } : item;
    });

  addFile("mimetype", "application/epub+zip", true);
  addFile("META-INF/container.xml", renderContainerXml());
  addFile("OEBPS/content.opf", renderOpf({
    metadata,
    chapters,
    resources,
    defaultCss: !hasCssResource,
  }));
  const linked = new Set(toc.map((item) => item.href.split("#")[0]!.toLowerCase()));
  const nonLinear = resources
    .filter((resource) => resource.linear === false && resource.mediaType === XHTML_MEDIA_TYPE && !linked.has(resource.href.toLowerCase()))
    .map((resource) => {
      const isCover = /cover/i.test(resource.href) || /cover/i.test(resource.id);
      const isTitle = /title/i.test(resource.href);
      return { href: resource.href, title: isCover ? "Cover" : isTitle ? "Title page" : resource.id, type: isCover ? "cover" : isTitle ? "titlepage" : "frontmatter" };
    });
  addFile("OEBPS/toc.xhtml", renderToc(metadata, toc, nonLinear));
  for (const resource of resources) {
    if (resource.mediaType !== "application/x-dtbncx+xml") continue;
    // An NCX needs at least one navPoint.
    const ncxItems = toc.length ? toc : chapters.slice(0, 1).map((chapter) => ({ id: chapter.id, href: chapter.href, title: metadata.title || chapter.id, level: 1 }));
    resource.data = Buffer.from(renderNcx(metadata, ncxItems, resource.href), "utf8");
  }

  if (!hasCssResource) {
    addFile("OEBPS/styles/book.css", renderDefaultCss());
  }

  for (const chapter of chapters) {
    addFile(`OEBPS/${chapter.href}`, chapter.xhtml);
  }

  for (const resource of resources) {
    addFile(`OEBPS/${resource.href}`, resource.data);
  }

  const buffer = await writeZip(files);

  const validation = await validateEpubBuffer(buffer);
  if (!validation.valid) {
    throw new Error(`EPUB gerado e invalido:\n${validation.errors.join("\n")}`);
  }
  // Anything the repair pass could not fix is reported, never fatal.
  warnings.push(...validation.repairable, ...validation.warnings);

  return {
    buffer,
    warnings,
    stats: {
      chapterCount: chapters.length,
      resourceCount: resources.length,
      imageCount: resources.filter((resource) => resource.mediaType.startsWith("image/")).length,
      stylesheetCount: resources.filter((resource) => resource.mediaType === "text/css").length + (hasCssResource ? 0 : 1),
      tocItemCount: toc.length,
      textWords: chapters.reduce((sum, chapter) => sum + countBodyWords(chapter.xhtml), 0),
      validatedXhtmlCount: validation.stats.xhtmlCount,
      brokenReferenceCount: 0,
      fidelityMode: "reflowable-semantic",
    },
  };
}

export async function buildEpubFromLyceumPackage(
  pkg: LyceumPackage,
  metadata?: Partial<LyceumBookMetadata>,
  conversionOptions?: ExportInput["conversionOptions"],
) {
  return (await createEpubArchive(pkg, metadata, conversionOptions)).buffer;
}

export class EpubExporter implements LyceumExporter {
  outputFormat = "epub" as const;

  canExport(pkg: ExportInput["package"]) {
    return pkg.textual
      ? { supported: true }
      : { supported: false, reason: "O pacote .lyceum nao possui conteudo textual." };
  }

  async export(input: ExportInput): Promise<ExportResult> {
    if (!input.package.textual) {
      throw new Error("O pacote .lyceum nao possui conteudo textual exportavel para EPUB.");
    }

    await fs.promises.mkdir(path.dirname(input.outputPath), { recursive: true });
    const epub = await createEpubArchive(input.package, input.metadata, input.conversionOptions);

    await fs.promises.writeFile(input.outputPath, epub.buffer);

    return {
      outputPath: input.outputPath,
      outputFormat: "epub",
      report: {
        outputFormat: "epub",
        warnings: epub.warnings,
        stats: epub.stats,
      },
    };
  }
}
