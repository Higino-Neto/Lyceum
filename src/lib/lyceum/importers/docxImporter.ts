import fs from "node:fs";
import { JSDOM } from "jsdom";
import type { ImportInput, ImportResult, LyceumImporter } from "../schema/types";
import { buildDocxPrintDocument, convertDocx, createXmlParser, DocxCorruptError, type DocxPageSetup, type XmlParser } from "../docx";
import { writeAssembledBook } from "./bookAssembly";
import { LyceumImportError } from "./importErrors";

/**
 * DOCX (WordprocessingML) importer. The conversion itself lives in
 * `src/lib/lyceum/docx`, shared with the phone; this adapter reads the file
 * and writes the .lyceum package.
 */

let parser: XmlParser | null = null;

export function nodeXmlParser(): XmlParser {
  parser ??= createXmlParser(new JSDOM("").window.DOMParser);
  return parser;
}

let serializer: ((document: Document) => string) | null = null;

export function nodeXmlSerializer(): (document: Document) => string {
  if (!serializer) {
    const xmlSerializer = new (new JSDOM("").window.XMLSerializer)();
    serializer = (document) => xmlSerializer.serializeToString(document);
  }
  return serializer;
}

export class DocxImporter implements LyceumImporter {
  constructor(readonly inputFormat: "docx" = "docx") {}

  async import(input: ImportInput): Promise<ImportResult> {
    const bytes = await fs.promises.readFile(input.sourcePath);
    let conversion;
    try {
      conversion = await convertDocx(bytes, {
        parseXml: nodeXmlParser(),
        onProgress: (progress, message) => input.onProgress?.(progress * 0.85, message),
      });
    } catch (error) {
      if (error instanceof DocxCorruptError) throw new LyceumImportError("corrupt", error.message);
      if (error instanceof Error && /XML invalido/.test(error.message)) throw new LyceumImportError("corrupt", error.message);
      throw error;
    }
    const { metadata } = conversion;
    return writeAssembledBook(input, "docx", {
      metadata: {
        title: metadata.title,
        author: metadata.author,
        description: metadata.description,
        subject: metadata.keywords?.length ? metadata.keywords : metadata.subject,
        language: metadata.language,
        publishDate: metadata.created?.slice(0, 10),
      },
      chapters: conversion.chapters,
      resources: conversion.resources,
      stylesheets: [conversion.stylesheetHref],
      toc: conversion.toc,
      warnings: conversion.warnings,
      stats: {
        ...conversion.stats,
        noteCount: Number(conversion.stats.footnotes ?? 0) + Number(conversion.stats.endnotes ?? 0),
      },
    });
  }
}

export interface DocxPrintPreparation {
  title?: string;
  author?: string;
  language?: string;
  subject?: string;
  keywords?: string[];
  templates: DocxPageSetup["templates"];
  titlePage: boolean;
  evenAndOddHeaders: boolean;
  /** Top and bottom page margins of the main section, in points (header and footer bands). */
  headerBandPt: number;
  footerBandPt: number;
  warnings: string[];
  stats: Record<string, number | string | boolean>;
}

/**
 * Writes the self-contained, paginated HTML of a Word document (its own page
 * size, margins, columns and sections) for Chromium's printToPDF, and returns
 * what the printer needs besides it: the header/footer templates.
 */
export async function prepareDocxPrintFile(
  sourcePath: string,
  htmlPath: string,
  onProgress?: (progress: number, message?: string) => void,
): Promise<DocxPrintPreparation> {
  const bytes = await fs.promises.readFile(sourcePath);
  let conversion;
  try {
    conversion = await convertDocx(bytes, { parseXml: nodeXmlParser(), onProgress });
  } catch (error) {
    if (error instanceof DocxCorruptError) throw new LyceumImportError("corrupt", error.message);
    if (error instanceof Error && /XML invalido/.test(error.message)) throw new LyceumImportError("corrupt", error.message);
    throw error;
  }
  await fs.promises.writeFile(htmlPath, buildDocxPrintDocument(conversion), "utf8");
  const { metadata, pageSetup } = conversion;
  return {
    title: metadata.title,
    author: metadata.author,
    language: metadata.language,
    subject: metadata.subject,
    keywords: metadata.keywords,
    templates: pageSetup.templates,
    titlePage: pageSetup.titlePage,
    evenAndOddHeaders: pageSetup.evenAndOddHeaders,
    headerBandPt: pageSetup.mainSection.margins.topPt,
    footerBandPt: pageSetup.mainSection.margins.bottomPt,
    warnings: conversion.warnings,
    stats: conversion.stats,
  };
}
