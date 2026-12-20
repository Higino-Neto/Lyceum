import { openZip } from "../package/zipArchive";
import { decodeTextBytes, parseContainerXml } from "./containerParser";
import { parseOpfDocument } from "./opfParser";
import { dirname, normalizeZipPath, resolveZipPath, splitHref } from "./resourceGraph";
import { inspectXhtml } from "./htmlSanitizer";
import type { DocumentFacts } from "../dom/xmlStream";
import { extractCssReferences } from "./cssSanitizer";

export interface EpubValidationResult {
  /** False only for fatal problems (no container/OPF, unreadable XHTML, no content). */
  valid: boolean;
  errors: string[];
  /**
   * Problems a reader survives and the exporter repairs before writing:
   * broken links and anchors, missing resources, duplicate ids. Reported as
   * warnings, never fatal.
   */
  repairable: string[];
  warnings: string[];
  stats: {
    manifestItemCount: number;
    spineItemCount: number;
    xhtmlCount: number;
    resourceCount: number;
  };
}

function isExternalReference(href: string) {
  return !href || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(href);
}

function referencedHrefs(facts: DocumentFacts) {
  const refs: string[] = [];
  for (const { href, src, data, poster, srcset } of facts.references) {
    for (const value of [href, src, data, poster]) if (value) refs.push(value);
    if (srcset) refs.push(...srcset.split(",").map((part) => part.trim().split(/\s+/)[0]!).filter(Boolean));
  }
  return refs;
}

function duplicateIds(ids: string[]) {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) duplicates.add(id);
    seen.add(id);
  }
  return [...duplicates];
}

export async function validateEpubBuffer(input: Uint8Array | ArrayBuffer | Buffer): Promise<EpubValidationResult> {
  const errors: string[] = [];
  const repairable: string[] = [];
  const warnings: string[] = [];
  let manifestItemCount = 0;
  let spineItemCount = 0;
  let xhtmlCount = 0;
  let resourceCount = 0;

  try {
    const zip = await openZip(input);
    const entries = new Map(zip.names.map((name) => [normalizeZipPath(name).toLowerCase(), name] as const));
    const readText = async (name: string) => decodeTextBytes((await zip.read(name)) ?? new Uint8Array());
    const mimetype = zip.names.includes("mimetype") ? await readText("mimetype") : "";
    if (mimetype !== "application/epub+zip") errors.push("mimetype ausente ou incorreto.");

    const containerEntry = entries.get("meta-inf/container.xml");
    if (!containerEntry) throw new Error("META-INF/container.xml ausente.");
    const container = parseContainerXml(await readText(containerEntry));
    const opfEntry = entries.get(normalizeZipPath(container.opfPath).toLowerCase());
    if (!opfEntry) throw new Error(`OPF ausente: ${container.opfPath}`);
    const opf = parseOpfDocument(await readText(opfEntry));
    const opfDirectory = dirname(container.opfPath);
    const idsByDocument = new Map<string, Set<string>>();
    const pendingReferences: Array<{ from: string; href: string }> = [];
    manifestItemCount = opf.manifest.size;
    spineItemCount = opf.spine.length;

    for (const spineItem of opf.spine) {
      if (!opf.manifest.has(spineItem.idref)) repairable.push(`Spine referencia id inexistente: ${spineItem.idref}`);
    }

    for (const item of opf.manifest.values()) {
      const entryPath = resolveZipPath(opfDirectory, item.href);
      const entry = entries.get(entryPath.toLowerCase());
      if (!entry) {
        repairable.push(`Recurso do manifesto ausente: ${entryPath}`);
        continue;
      }
      resourceCount += 1;
      if (item.mediaType === "text/css" || /\.css$/i.test(entryPath)) {
        const css = await readText(entry);
        for (const href of extractCssReferences(css)) {
          if (isExternalReference(href) || href.startsWith("data:")) continue;
          const target = resolveZipPath(dirname(entryPath), splitHref(href).pathname);
          if (target && !entries.has(target.toLowerCase())) repairable.push(`Referencia CSS quebrada em ${entryPath}: ${href}`);
        }
      }
      if (!/xhtml|html/i.test(item.mediaType) && !/\.x?html?$/i.test(entryPath)) continue;

      xhtmlCount += 1;
      const xhtml = await readText(entry);
      const { facts, error } = inspectXhtml(xhtml, entryPath);
      if (!facts) {
        errors.push(error);
        continue;
      }
      idsByDocument.set(entryPath.toLowerCase(), new Set(facts.ids));
      for (const id of duplicateIds(facts.ids)) repairable.push(`ID duplicado em ${entryPath}: #${id}`);
      for (const href of referencedHrefs(facts)) {
        if (isExternalReference(href)) continue;
        pendingReferences.push({ from: entryPath, href });
        const pathname = splitHref(href).pathname;
        const target = pathname ? resolveZipPath(dirname(entryPath), pathname) : "";
        if (target && !entries.has(target.toLowerCase())) repairable.push(`Referencia quebrada em ${entryPath}: ${href}`);
      }
    }

    for (const reference of pendingReferences) {
      const { pathname, suffix } = splitHref(reference.href);
      const fragment = suffix.startsWith("#") ? suffix.slice(1).split("?", 1)[0] : "";
      if (!fragment) continue;
      const targetPath = pathname ? resolveZipPath(dirname(reference.from), pathname) : reference.from;
      const targetIds = idsByDocument.get(targetPath.toLowerCase());
      if (!targetIds) continue;
      let decodedFragment = fragment;
      try { decodedFragment = decodeURIComponent(fragment); } catch { /* Validate the literal fragment. */ }
      if (!targetIds.has(decodedFragment)) repairable.push(`Anchor quebrado em ${reference.from}: ${reference.href}`);
    }

    if (spineItemCount === 0) warnings.push("EPUB sem itens no spine.");
    if (xhtmlCount === 0) errors.push("EPUB sem documentos XHTML.");
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
  }

  return {
    valid: errors.length === 0,
    errors: [...new Set(errors)],
    repairable: [...new Set(repairable)],
    warnings: [...new Set(warnings)],
    stats: { manifestItemCount, spineItemCount, xhtmlCount, resourceCount },
  };
}
