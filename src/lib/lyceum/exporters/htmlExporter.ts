import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { JSDOM } from "jsdom";
import type sharpType from "sharp";
import type { ExportInput, ExportResult, LyceumConversionOptions, LyceumExporter, LyceumTextualResource, LyceumTocItem } from "../schema/types";
import { mergeDefinedBookMetadata } from "../schema/manifest";
import { escapeXml } from "../textual";
import { countBodyWords } from "../epub/htmlSanitizer";
import { textualResourcePath } from "../package/paths";

const require = createRequire(import.meta.url);

function normalizeHref(value: string) {
  const withoutQuery = value.split("#")[0].split("?")[0];
  const decoded = (() => {
    try {
      return decodeURIComponent(withoutQuery);
    } catch {
      return withoutQuery;
    }
  })();
  return path.posix.normalize(decoded.replace(/\\/g, "/")).replace(/^(\.\.\/)+/, "").replace(/^\.\//, "");
}

function resolveChapterHref(chapterHref: string, href: string) {
  if (/^(?:[a-z]+:|#)/i.test(href)) return null;
  const chapterDir = path.posix.dirname(chapterHref.replace(/\\/g, "/"));
  return normalizeHref(path.posix.join(chapterDir === "." ? "" : chapterDir, href));
}

function safeDocumentId(value: string) {
  return value.replace(/[^a-zA-Z0-9_.:-]/g, "-") || "chapter";
}

function decodeFragment(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

interface ChapterTarget {
  sectionId: string;
  anchorPrefix: string;
}

function internalTarget(
  chapterHref: string,
  href: string,
  chapterTargets: Map<string, ChapterTarget>,
  currentTarget: ChapterTarget,
) {
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(href)) return null;
  const [pathAndQuery, fragment = ""] = href.split("#", 2);
  const pathname = pathAndQuery.split("?", 1)[0];
  const target = pathname
    ? chapterTargets.get((resolveChapterHref(chapterHref, pathname) || "").toLowerCase())
    : currentTarget;
  if (!target) return null;
  return fragment
    ? `#${target.anchorPrefix}--${safeDocumentId(decodeFragment(fragment))}`
    : `#${target.sectionId}`;
}

const TOC_TITLES: Record<string, string> = {
  pt: "Sumário",
  es: "Índice",
  fr: "Table des matières",
  de: "Inhaltsverzeichnis",
  it: "Indice",
};

/** Localized heading of the generated table of contents. */
export function tocTitleForLanguage(language: string | undefined) {
  return TOC_TITLES[(language || "").toLowerCase().split(/[-_]/)[0] || ""] || "Contents";
}

/**
 * A table of contents at the start of the document, linking to the rewritten
 * chapter anchors. Levels nest through CSS indentation so a malformed TOC
 * (level jumps) can never produce invalid list markup.
 */
function renderToc(
  toc: LyceumTocItem[],
  chapterTargets: Map<string, ChapterTarget>,
  title: string,
) {
  const root: ChapterTarget = { sectionId: "", anchorPrefix: "" };
  const items = toc
    .map((item) => {
      const href = internalTarget("", item.href, chapterTargets, root);
      if (!href || href === "#") return "";
      const level = Math.max(1, Math.min(6, Math.floor(item.level || 1)));
      return `    <li class="lyceum-toc-level-${level}"><a href="${escapeXml(href)}">${escapeXml(item.title || "")}</a></li>`;
    })
    .filter(Boolean);
  if (!items.length) return "";
  return `<nav class="lyceum-toc" role="doc-toc" aria-label="${escapeXml(title)}">
  <h1>${escapeXml(title)}</h1>
  <ol>
${items.join("\n")}
  </ol>
</nav>`;
}

const TOC_CSS = `
    .lyceum-toc { break-after: page; }
    .lyceum-toc ol { list-style: none; padding: 0; margin: 0; }
    .lyceum-toc li { margin: 0.25em 0; }
    .lyceum-toc a { color: inherit; text-decoration: none; }
${[2, 3, 4, 5, 6].map((level) => `    .lyceum-toc-level-${level} { padding-left: ${(level - 1) * 1.5}em; }`).join("\n")}
`;

function resourceData(resource: LyceumTextualResource, rootPath: string) {
  if (resource.data instanceof ArrayBuffer) return Buffer.from(resource.data);
  if (resource.data) return Buffer.from(resource.data.buffer, resource.data.byteOffset, resource.data.byteLength);
  return fs.readFileSync(textualResourcePath(rootPath, resource.href));
}

function rewriteCssUrls(css: string, chapterHref: string, resourceLinks: Map<string, string>) {
  return css.replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi, (match, quote, href) => {
    const resolved = resolveChapterHref(chapterHref, href);
    const replacement = resolved ? resourceLinks.get(resolved.toLowerCase()) : undefined;
    return replacement ? `url(${quote}${replacement}${quote})` : match;
  });
}

function rewriteChapterDocument(
  html: string,
  chapterHref: string,
  resourceLinks: Map<string, string>,
  chapterTargets: Map<string, ChapterTarget>,
  currentTarget: ChapterTarget,
) {
  const dom = new JSDOM(html, { contentType: "text/html" });
  const document = dom.window.document;
  for (const element of Array.from(document.querySelectorAll("[id], [name]"))) {
    for (const attribute of ["id", "name"]) {
      const value = element.getAttribute(attribute);
      if (value) element.setAttribute(attribute, `${currentTarget.anchorPrefix}--${safeDocumentId(value)}`);
    }
  }
  for (const element of Array.from(document.querySelectorAll("*"))) {
    for (const attribute of ["src", "href", "data", "poster", "xlink:href"]) {
      const href = element.getAttribute(attribute);
      if (!href) continue;
      if (attribute === "href") {
        const target = internalTarget(chapterHref, href, chapterTargets, currentTarget);
        if (target) {
          element.setAttribute(attribute, target);
          continue;
        }
      }
      const resolved = resolveChapterHref(chapterHref, href);
      const replacement = resolved ? resourceLinks.get(resolved.toLowerCase()) : undefined;
      if (replacement) element.setAttribute(attribute, replacement);
    }
    const srcset = element.getAttribute("srcset");
    if (srcset) {
      element.setAttribute("srcset", srcset.split(",").map((candidate) => {
        const [href, descriptor] = candidate.trim().split(/\s+/, 2);
        const resolved = resolveChapterHref(chapterHref, href);
        const replacement = resolved ? resourceLinks.get(resolved.toLowerCase()) : undefined;
        return `${replacement || href}${descriptor ? ` ${descriptor}` : ""}`;
      }).join(", "));
    }
    const style = element.getAttribute("style");
    if (style) element.setAttribute("style", rewriteCssUrls(style, chapterHref, resourceLinks));
  }
  for (const style of Array.from(document.querySelectorAll("style"))) {
    style.textContent = rewriteCssUrls(style.textContent || "", chapterHref, resourceLinks);
  }
  return {
    body: document.body.innerHTML,
    styles: Array.from(document.head.querySelectorAll("style")).map((style) => style.outerHTML),
  };
}

/**
 * The picture of an opening page that is nothing but the cover, and whether it
 * is close enough to the shape of the paper to fill it with hardly a cut.
 */
async function coverPicture(body: string, paper: LyceumConversionOptions["pdfPageSize"], outputDir: string) {
  const document = new JSDOM(body, { contentType: "text/html" }).window.document;
  if (document.body.textContent?.trim()) return null;
  const pictures = document.querySelectorAll("img, image");
  if (pictures.length !== 1) return null;
  const picture = pictures[0]!;
  const source = picture.getAttribute("src") || picture.getAttribute("href") || picture.getAttribute("xlink:href");
  if (!source || /^[a-z]+:/i.test(source)) return null;
  const bytes = await fs.promises.readFile(path.join(outputDir, ...source.split("/"))).catch(() => null);
  if (!bytes) return null;
  const { width, height } = await (require("sharp") as typeof sharpType)(bytes).metadata().catch(() => ({ width: 0, height: 0 }));
  if (!width || !height) return null;
  const [paperWidth, paperHeight] = PAPER_MM[paper ?? "A4"] ?? PAPER_MM.A4;
  const difference = (width / height) / (paperWidth / paperHeight);
  return { source, fills: difference > 0.82 && difference < 1.22 };
}

const PAPER_MM: Record<string, [number, number]> & { A4: [number, number] } = {
  A4: [210, 297], A5: [148, 210], Letter: [216, 279], Legal: [216, 356],
};

const COVER_CSS = `
    @media print {
      @page lyceum-cover { margin: 0; }
      .lyceum-cover { page: lyceum-cover; break-after: page; height: 100vh; overflow: hidden; }
    }
    .lyceum-cover img { display: block; width: 100%; height: 100%; margin: 0; padding: 0; }
`;

function clamp(value: number | undefined, fallback: number, min: number, max: number) {
  return Math.min(max, Math.max(min, Number.isFinite(value) ? Number(value) : fallback));
}

function printCss(options: LyceumConversionOptions = {}) {
  const top = clamp(options.pdfMarginTopMm, 16, 0, 60);
  const right = clamp(options.pdfMarginRightMm, 15, 0, 60);
  const bottom = clamp(options.pdfMarginBottomMm, 18, 0, 60);
  const left = clamp(options.pdfMarginLeftMm, 15, 0, 60);
  const lineHeight = clamp(options.pdfLineHeight, 1.45, 1, 2.4);
  const paragraphSpacing = clamp(options.pdfParagraphSpacingEm, 0.85, 0, 3);
  const fontSize = clamp(options.pdfFontSizePt, 11, 7, 24);
  const chapterBreak = options.pdfChapterPageBreaks === false ? "auto" : "page";
  return `
    @page { size: ${options.pdfPageSize || "A4"}; margin: ${top}mm ${right}mm ${bottom}mm ${left}mm; }
    html, body { background: white; color: black; }
    body { margin: 0; font-size: ${fontSize}pt; line-height: ${lineHeight}; }
    p { margin-top: 0 !important; margin-bottom: ${paragraphSpacing}em !important; line-height: ${lineHeight} !important; }
    li, blockquote, figcaption { line-height: ${lineHeight}; }
    .lyceum-chapter { display: flow-root; }
    .lyceum-chapter + .lyceum-chapter { break-before: ${chapterBreak}; }
    img, svg, table, pre { max-width: 100%; }
    img { height: auto; }
    table { break-inside: avoid; border-collapse: collapse; }
    h1, h2, h3 { break-after: avoid; }
    figure, blockquote, pre { break-inside: avoid; }
  `;
}

export class HtmlExporter implements LyceumExporter {
  outputFormat = "html" as const;

  canExport(pkg: ExportInput["package"]) {
    return pkg.textual
      ? { supported: true }
      : { supported: false, reason: "O pacote .lyceum nao possui conteudo textual." };
  }

  async export(input: ExportInput): Promise<ExportResult> {
    if (!input.package.textual) {
      throw new Error("O pacote .lyceum nao possui conteudo textual exportavel para HTML.");
    }

    const metadata = mergeDefinedBookMetadata(input.package.metadata, input.metadata);
    const options = input.conversionOptions || {};
    const outputDir = path.dirname(input.outputPath);
    const filesDirName = `${path.basename(input.outputPath, path.extname(input.outputPath))}_files`;
    const filesDir = path.join(outputDir, filesDirName);
    const resourceLinks = new Map<string, string>();

    for (const resource of input.package.textual.resources || []) {
      const safeHref = normalizeHref(resource.href);
      const targetPath = path.join(filesDir, ...safeHref.split("/"));
      await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
      await fs.promises.writeFile(targetPath, resourceData(resource, input.package.rootPath));
      resourceLinks.set(safeHref.toLowerCase(), `${filesDirName}/${safeHref}`);
    }

    const chapterTargets = new Map(input.package.textual.chapters.map((chapter) => {
      const anchorPrefix = `lyceum-${safeDocumentId(chapter.id)}`;
      return [normalizeHref(chapter.href).toLowerCase(), { sectionId: anchorPrefix, anchorPrefix }];
    }));
    const chapterDocuments = input.package.textual.chapters.map((chapter) => ({
      chapter,
      target: chapterTargets.get(normalizeHref(chapter.href).toLowerCase())!,
      document: rewriteChapterDocument(
        chapter.xhtml,
        chapter.href,
        resourceLinks,
        chapterTargets,
        chapterTargets.get(normalizeHref(chapter.href).toLowerCase())!,
      ),
    }));
    const stylesheetLinks = (input.package.textual.resources || [])
      .filter((resource) => resource.mediaType === "text/css")
      .map((resource) => resourceLinks.get(normalizeHref(resource.href).toLowerCase()))
      .filter((href): href is string => Boolean(href))
      .map((href) => `  <link rel="stylesheet" href="${escapeXml(href)}" />`)
      .join("\n");
    const inlineStyles = chapterDocuments.flatMap((item) => item.document.styles).join("\n");
    const tocHtml = options.htmlIncludeToc === true
      ? renderToc(input.package.textual.toc, chapterTargets, tocTitleForLanguage(metadata.language))
      : "";
    const opening = chapterDocuments[0];
    const cover = opening ? await coverPicture(opening.document.body, options.pdfPageSize, outputDir) : null;
    if (opening && cover) {
      opening.document.body = `<img src="${escapeXml(cover.source)}" alt="" style="object-fit:${cover.fills ? "cover" : "contain"}" />`;
    }
    const body = (tocHtml ? `${tocHtml}\n` : "") + chapterDocuments
      .map(({ chapter, document, target }, index) => `<section class="lyceum-chapter${cover && index === 0 ? " lyceum-cover" : ""}" id="${escapeXml(target.sectionId)}" data-lyceum-chapter="${escapeXml(chapter.id)}">\n${document.body}\n</section>`)
      .join("\n");
    const html = `<!doctype html>
<html lang="${escapeXml(metadata.language || "und")}">
<head>
  <meta charset="utf-8" />
  <title>${escapeXml(metadata.title)}</title>
${stylesheetLinks}
${inlineStyles}
  <style>
${printCss(options)}${tocHtml ? TOC_CSS : ""}${cover ? COVER_CSS : ""}
  </style>
</head>
<body>
${body}
</body>
</html>`;

    await fs.promises.mkdir(outputDir, { recursive: true });
    await fs.promises.writeFile(input.outputPath, html, "utf8");

    return {
      outputPath: input.outputPath,
      outputFormat: "html",
      report: {
        outputFormat: "html",
        warnings: [],
        stats: {
          chapterCount: input.package.textual.chapters.length,
          resourceCount: resourceLinks.size,
          stylesheetCount: (input.package.textual.resources || []).filter((resource) => resource.mediaType === "text/css").length,
          printReady: true,
          tocItemCount: input.package.textual.toc.length,
          tocIncluded: Boolean(tocHtml),
          textWords: countBodyWords(body),
          internalLinkMapping: true,
        },
      },
    };
  }
}
