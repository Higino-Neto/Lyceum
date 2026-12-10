import path from "node:path";
import type {
  BookFormat,
  LyceumBookMetadata,
  LyceumContentKind,
  LyceumManifest,
  LyceumMetadataEntry,
} from "./types";
import { resolveBookLanguage, UNDETERMINED_LANGUAGE } from "../metadata/bookLanguage";

export function createPackageId(sourcePath: string, createdAt: string) {
  const baseName = path.basename(sourcePath).replace(/\W+/g, "-").replace(/^-|-$/g, "");
  const parsedDate = Date.parse(createdAt);
  const suffix = Number.isFinite(parsedDate) ? parsedDate.toString(36) : "undated";
  return `lyceum-${baseName || "book"}-${suffix}`;
}

export function createManifest(args: {
  sourcePath: string;
  sourceFormat: BookFormat;
  metadata: LyceumBookMetadata;
  primaryContentKind: LyceumContentKind;
  contentKinds: LyceumContentKind[];
  now?: string;
}): LyceumManifest {
  const createdAt = args.now || new Date().toISOString();

  return {
    schemaVersion: 1,
    packageId: createPackageId(args.sourcePath, createdAt),
    title: args.metadata.title,
    sourceFormat: args.sourceFormat,
    originalFileName: path.basename(args.sourcePath),
    primaryContentKind: args.primaryContentKind,
    contentKinds: Array.from(new Set(args.contentKinds)),
    createdAt,
    updatedAt: createdAt,
  };
}

/**
 * Book metadata with defaults. A missing language comes from the text
 * sample when one is given (function words, script), else "und".
 */
export function mergeBookMetadata(
  fallbackTitle: string,
  metadata: Partial<LyceumBookMetadata> | undefined,
  textSample?: string,
): LyceumBookMetadata {
  return {
    title: metadata?.title?.trim() || fallbackTitle,
    author: metadata?.author || undefined,
    language: resolveBookLanguage([metadata?.language], textSample),
    identifier: metadata?.identifier || undefined,
    publisher: metadata?.publisher || undefined,
    description: metadata?.description || undefined,
    publishDate: metadata?.publishDate || undefined,
    subject: metadata?.subject || undefined,
    rights: metadata?.rights || undefined,
    contributor: metadata?.contributor || undefined,
    authorSort: metadata?.authorSort || undefined,
    titleSort: metadata?.titleSort || undefined,
    series: metadata?.series || undefined,
    seriesIndex: metadata?.seriesIndex || undefined,
    groupPosition: metadata?.groupPosition || undefined,
    displaySeq: metadata?.displaySeq || undefined,
    isbn: metadata?.isbn || undefined,
    asin: metadata?.asin || undefined,
    rating: metadata?.rating || undefined,
    timestamp: metadata?.timestamp || undefined,
    coverResourceId: metadata?.coverResourceId || undefined,
    coverHref: metadata?.coverHref || undefined,
    coverPageHref: metadata?.coverPageHref || undefined,
    titles: metadata?.titles,
    creators: metadata?.creators,
    contributors: metadata?.contributors,
    identifiers: metadata?.identifiers,
    subjects: metadata?.subjects,
    dates: metadata?.dates,
    customMetadata: metadata?.customMetadata,
  };
}

export function mergeDefinedBookMetadata(
  base: LyceumBookMetadata,
  overrides: Partial<LyceumBookMetadata> | undefined,
): LyceumBookMetadata {
  const metadata = { ...base };

  for (const [key, value] of Object.entries(overrides || {}) as Array<
    [keyof LyceumBookMetadata, LyceumBookMetadata[keyof LyceumBookMetadata] | undefined]
  >) {
    if (value !== undefined && value !== null) {
      (metadata as Record<keyof LyceumBookMetadata, LyceumBookMetadata[keyof LyceumBookMetadata]>)[key] = value;
    }
  }

  dropStaleStructuredMetadata(metadata, base, overrides);
  metadata.title = metadata.title?.trim() || base.title;
  metadata.language = metadata.language || base.language || UNDETERMINED_LANGUAGE;
  return metadata;
}

function joinedValues(entries: LyceumMetadataEntry[] | undefined, separator: string) {
  return entries?.map((entry) => entry.value.trim()).filter(Boolean).join(separator);
}

function subjectList(value: LyceumBookMetadata["subject"]) {
  return (Array.isArray(value) ? value : value ? [value] : []).map((item) => item.trim()).filter(Boolean).join("; ");
}

/**
 * Structured entries (titles, creators...) win over the plain fields when an
 * exporter writes them, so an override of the plain field must replace them:
 * otherwise a new title or author would be silently ignored. Entries are only
 * dropped when the override really differs from what they say.
 */
function dropStaleStructuredMetadata(
  metadata: LyceumBookMetadata,
  base: LyceumBookMetadata,
  overrides: Partial<LyceumBookMetadata> | undefined,
) {
  if (!overrides) return;
  const differs = (override: string | undefined, current: string | undefined) =>
    override !== undefined && override !== null && override.trim() !== "" && override.trim() !== (current ?? "").trim();
  if (!overrides.titles && differs(overrides.title, base.titles?.[0]?.value)) delete metadata.titles;
  if (!overrides.creators && overrides.author !== undefined) {
    const authors = (base.creators || []).filter((entry) => !entry.role || entry.role === "aut");
    const normalize = (value: string | undefined) => (value || "").split(/\s*(?:&|;)\s*/).map((part) => part.trim()).filter(Boolean).join(" & ");
    if (differs(normalize(overrides.author), normalize(joinedValues(authors, " & ")))) delete metadata.creators;
  }
  if (!overrides.creators && metadata.creators?.length && differs(overrides.authorSort, metadata.creators[0]?.fileAs)) {
    metadata.creators = metadata.creators.map((entry, index) => {
      if (index !== 0) return entry;
      const refinements = { ...(entry.refinements || {}) };
      delete refinements["file-as"];
      return { ...entry, fileAs: overrides.authorSort, refinements };
    });
  }
  if (!overrides.titles && metadata.titles?.length && differs(overrides.titleSort, metadata.titles[0]?.fileAs)) {
    metadata.titles = metadata.titles.map((entry, index) => {
      if (index !== 0) return entry;
      const refinements = { ...(entry.refinements || {}) };
      delete refinements["file-as"];
      return { ...entry, fileAs: overrides.titleSort, refinements };
    });
  }
  if (!overrides.contributors && differs(overrides.contributor, joinedValues(base.contributors, ", "))) delete metadata.contributors;
  if (!overrides.subjects && overrides.subject !== undefined && differs(subjectList(overrides.subject), joinedValues(base.subjects, "; "))) {
    delete metadata.subjects;
  }
  if (!overrides.dates && differs(overrides.publishDate, base.dates?.[0]?.value)) delete metadata.dates;
  if (!overrides.identifiers && differs(overrides.identifier, base.identifier) && metadata.identifiers?.length) {
    // Keep the other identifiers (ISBN, ASIN...); the new one becomes the primary.
    metadata.identifiers = [
      { value: overrides.identifier!.trim(), id: "bookid" },
      ...metadata.identifiers.filter((entry) => entry.value !== base.identifier),
    ];
  }
}
