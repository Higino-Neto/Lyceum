import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import AdmZip from "adm-zip";
import { PDFDocument } from "pdf-lib";
import { extractFirstCbzImage, inspectCbzPageCount, parseCbzBuffer } from "../../src/lib/lyceum/importers/cbzImporter";
import { renderPdfPageToPng } from "../../src/lib/lyceum/pdf/pageRenderer";
import { DEFAULT_PAGE_LOOK, hasSettablePages } from "../../src/core/page-reader/look";
import { COVER_READABLE_FORMATS } from "../../src/lib/lyceum/metadata/capabilities";
import { findPageEngine, setPagesOnce } from "./page-reader";
import { findDocxCoverImage } from "../../src/lib/lyceum/docx/coverImage";
import { decodePdfInfoString, isJunkPdfAuthor, isUnhelpfulPdfTitle } from "../../src/core/metadata/pdfInfoText";

export { findDocxCoverImage };

import {
  THUMBNAIL_EXTENSIONS,
  findThumbnailByHash,
  type BookFileType,
  type EmbeddedBookMetadata,
  type EpubMetadata,
  type PdfMetadata,
} from "./book-file-basics";

export * from "./book-file-basics";

const require = createRequire(import.meta.url);

export const THUMB_WIDTH = 160;
const THUMB_WEBP_QUALITY = 72;

export async function extractBookMetadata(
  filePath: string,
  fileType: string | null | undefined,
): Promise<EmbeddedBookMetadata | null> {
  const { readBookMetadataFromFile } = await import("../../src/lib/lyceum/metadata/fileMetadata");
  const fields = await readBookMetadataFromFile(filePath, fileType);
  if (Object.keys(fields).length === 0) return null;
  return { ...fields, producer: fields.publisher, creationDate: fields.publishDate };
}

export interface GenerateThumbnailOptions {
  thumbnailsDir: string;
  force?: boolean;
  /** A book without a cover shows its first page. */
  firstPage?: boolean;
  fileType?: BookFileType;
  logPrefix?: string;
  onWarning?: (message: string) => void;
}

export function formatPdfDate(pdfDate: string | undefined): string | undefined {
  if (!pdfDate) return undefined;

  const match = pdfDate.match(/D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?/);
  if (!match) {
    return pdfDate;
  }

  const year = match[1];
  const month = match[2] || "01";
  const day = match[3] || "01";
  const hour = match[4] || "00";
  const minute = match[5] || "00";
  const second = match[6] || "00";
  return `${year}-${month}-${day}T${hour}:${minute}:${second}`;
}

export async function extractPdfMetadata(
  filePath: string,
  logPrefix = "[DocumentProcessing]",
): Promise<PdfMetadata | null> {
  try {
    const pdfBytes = fs.readFileSync(filePath);
    const pdfDoc = await PDFDocument.load(pdfBytes, {
      ignoreEncryption: true,
    });

    const metadata: PdfMetadata = {};

    try {
      const catalog = pdfDoc.catalog as unknown as { get?: (key: string) => unknown } | undefined;
      if (catalog) {
        const infoRef = catalog.get?.("Info");
        if (infoRef) {
          const info = infoRef as { [key: string]: unknown };
          const getStr = (key: string): string | undefined => {
            try {
              const val = info[key];
              return typeof val?.toString === "function" ? val.toString() : undefined;
            } catch {
              return undefined;
            }
          };

          // pdf-lib returns raw PDF syntax ("(Impress\\343o)"); decode it and
          // drop generator defaults so the file name can be used instead.
          const title = decodePdfInfoString(getStr("Title"));
          const author = decodePdfInfoString(getStr("Author"));
          metadata.title = title && !isUnhelpfulPdfTitle(title, path.basename(filePath)) ? title : undefined;
          metadata.author = author && !isJunkPdfAuthor(author) ? author : undefined;
          metadata.subject = getStr("Subject");
          metadata.keywords = getStr("Keywords");
          metadata.creator = getStr("Creator");
          metadata.producer = getStr("Producer");

          const creationDate = getStr("CreationDate");
          const modDate = getStr("ModDate");
          if (creationDate) metadata.creationDate = formatPdfDate(creationDate);
          if (modDate) metadata.modificationDate = formatPdfDate(modDate);
        }
      }
    } catch (error) {
      console.error(`${logPrefix} Catalog metadata extraction failed:`, error);
    }

    return metadata;
  } catch (error) {
    console.error(`${logPrefix} Metadata extraction error:`, error);
    return null;
  }
}

export async function getPdfPageCount(
  filePath: string,
  logPrefix = "[DocumentProcessing]",
): Promise<number> {
  try {
    const pdfBytes = fs.readFileSync(filePath);
    const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
    return pdfDoc.getPageCount();
  } catch (error) {
    console.error(`${logPrefix} Error getting PDF page count:`, error);
    return 1;
  }
}

export async function getEpubChapterCount(
  filePath: string,
  logPrefix = "[DocumentProcessing]",
): Promise<number> {
  try {
    const zip = new AdmZip(filePath);
    const entries = zip.getEntries();
    const htmlEntries = entries.filter((entry) => {
      const name = entry.entryName.toLowerCase();
      return name.endsWith(".html") || name.endsWith(".xhtml") || name.endsWith(".htm");
    });
    return Math.max(htmlEntries.length, 1);
  } catch (error) {
    console.error(`${logPrefix} Error getting EPUB chapter count:`, error);
    return 1;
  }
}

export async function getCbzPageCount(
  filePath: string,
  logPrefix = "[DocumentProcessing]",
): Promise<number> {
  try {
    return Math.max(await inspectCbzPageCount(filePath), 1);
  } catch (error) {
    console.error(`${logPrefix} Error getting CBZ page count:`, error);
    return 1;
  }
}

export async function validateCbzFile(
  filePath: string,
): Promise<{ pageCount: number }> {
  try {
    const parsed = await parseCbzBuffer(await fs.promises.readFile(filePath));
    const pageCount = parsed.comic.pageCount;
    if (pageCount <= 0) {
      throw new Error("nenhuma imagem suportada foi encontrada");
    }
    return { pageCount };
  } catch (error) {
    const detail = error instanceof Error ? error.message : "nao foi possivel abrir o ZIP";
    throw new Error(`CBZ invalido: ${detail}`, { cause: error });
  }
}

export async function extractEpubMetadata(
  filePath: string,
  logPrefix = "[DocumentProcessing]",
): Promise<EpubMetadata | null> {
  try {
    const zip = new AdmZip(filePath);
    const entries = zip.getEntries();

    const containerEntry = entries.find((entry) => entry.entryName === "META-INF/container.xml");
    if (!containerEntry) return null;

    const containerXml = containerEntry.getData().toString("utf8");
    const rootFileMatch = containerXml.match(/full-path="([^"]+)"/);
    if (!rootFileMatch) return null;

    const opfPath = rootFileMatch[1];
    const opfEntry = entries.find((entry) => entry.entryName === opfPath || entry.entryName.endsWith(".opf"));
    if (!opfEntry) return null;

    const opfXml = opfEntry.getData().toString("utf8");
    const title = opfXml.match(/<dc:title[^>]*>([^<]+)<\/dc:title>/i)?.[1]?.trim();
    const author = opfXml.match(/<dc:creator[^>]*>([^<]+)<\/dc:creator>/i)?.[1]?.trim();
    const producer = opfXml.match(/<dc:publisher[^>]*>([^<]+)<\/dc:publisher>/i)?.[1]?.trim();

    return { title, author, producer };
  } catch (error) {
    console.error(`${logPrefix} Error extracting EPUB metadata:`, error);
    return null;
  }
}

/** Bigger books are left to be counted, and to get a cover, when they are opened. */
const MAX_SET_BYTES = 80 * 1024 * 1024;

/** Sets the pages of a book once, in a file that goes away after its use. */
async function withPages<T>(filePath: string, work: (pdf: string, printed: number) => Promise<T>): Promise<T | null> {
  if (!findPageEngine() || !hasSettablePages(filePath)) return null;
  if ((await fs.promises.stat(filePath)).size > MAX_SET_BYTES) return null;
  const folder = await fs.promises.mkdtemp(path.join(os.tmpdir(), "lyceum-pages-"));
  try {
    const pdf = path.join(folder, "pages.pdf");
    const { printed } = await setPagesOnce(filePath, pdf, DEFAULT_PAGE_LOOK);
    return await work(pdf, printed);
  } finally {
    await fs.promises.rm(folder, { recursive: true, force: true }).catch(() => undefined);
  }
}

const KINDLE_FILE = /\.(?:azw3|azw|mobi|prc)$/i;

/** Pages of a Kindle book by the length of its text, when they cannot be set. */
async function estimateKindlePages(filePath: string): Promise<number | null> {
  if (!KINDLE_FILE.test(filePath)) return null;
  try {
    const [{ readMobiBookText }, { estimateMobiPageOffsets }] = await Promise.all([
      import("../../src/lib/lyceum/mobi/azw3Pipeline"), import("../../src/lib/lyceum/kindle/mobiPages"),
    ]);
    const { text, htmlLength } = readMobiBookText(await fs.promises.readFile(filePath));
    return estimateMobiPageOffsets(text, htmlLength, { mode: "estimate" }).length || null;
  } catch {
    return null; // Protected, or not a book at all.
  }
}

/** Pages of the printed book, the same the reader shows; null when it has none to set. */
export async function countPrintedPages(filePath: string): Promise<number | null> {
  try {
    const printed = await withPages(filePath, async (_, pages) => pages);
    if (printed) return printed;
  } catch (error) {
    console.warn(`[DocumentProcessing] Could not count the pages of ${path.basename(filePath)}:`, error);
  }
  return estimateKindlePages(filePath);
}

export async function getBookPageCount(
  filePath: string,
  fileType: BookFileType | undefined,
  logPrefix?: string,
): Promise<number | undefined> {
  if (fileType === "pdf") return getPdfPageCount(filePath, logPrefix);
  if (fileType === "cbz") return getCbzPageCount(filePath, logPrefix);
  if (fileType === "docx") return getDocxPageCount(filePath);
  const printed = await countPrintedPages(filePath);
  return printed ?? (fileType === "epub" ? getEpubChapterCount(filePath, logPrefix) : undefined);
}

/** A broken or odd file is not a fault of the app: one line says it, without the stack. */
const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error)).split("\n")[0];

/** The picture the book carries as its cover, if it has one. */
async function generateCarriedThumbnail(filePath: string, fileType: BookFileType, outputPath: string, logPrefix: string): Promise<string | null> {
  if (!(COVER_READABLE_FORMATS as readonly string[]).includes(fileType)) return null;
  try {
    const { readBookCover } = await import("../../src/lib/lyceum/metadata/fileMetadata");
    const cover = await readBookCover(filePath, fileType);
    return cover ? await writeImageThumbnail(cover.data, outputPath) : null;
  } catch (error) {
    console.warn(`${logPrefix} Could not read a cover from ${path.basename(filePath)}: ${reasonOf(error)}`);
    return null;
  }
}

/** The picture the book carries as its cover, or else its first page. */
async function generateCoverThumbnail(
  filePath: string,
  fileType: BookFileType,
  outputPath: string,
  logPrefix: string,
): Promise<string | null> {
  const carried = await generateCarriedThumbnail(filePath, fileType, outputPath, logPrefix);
  if (carried) return carried;
  return withPages(filePath, async (pdf) => {
    const page = await renderPdfPageToPng(pdf, 1, { scale: 1.5, maxDimension: THUMB_WIDTH * 4 });
    return writeImageThumbnail(Buffer.from(page.data), outputPath);
  });
}

/** Large enough to be cut and put back in the book. */
const COVER_SIDE = 1800;

/** The cover of the file itself as a JPEG, at its own size: what it carries, or its first page. */
export async function writeOwnCover(filePath: string, fileType: string, outputPath: string): Promise<boolean> {
  const { readBookCover, writeCoverImageFile } = await import("../../src/lib/lyceum/metadata/fileMetadata");
  const drawPage = async (pdf: string) => Buffer.from((await renderPdfPageToPng(pdf, 1, { scale: 3, maxDimension: COVER_SIDE })).data);
  const carried = fileType === "pdf" || !(COVER_READABLE_FORMATS as readonly string[]).includes(fileType)
    ? null
    : await readBookCover(filePath, fileType).catch(() => null);
  const image = carried?.data ?? (fileType === "pdf" ? await drawPage(filePath) : await withPages(filePath, drawPage));
  if (!image) return false;
  await writeCoverImageFile(image, outputPath);
  return true;
}

/** File names the app itself writes, checked before falling back to a directory scan. */
export async function generateThumbnail(
  filePath: string,
  fileHash: string,
  options: GenerateThumbnailOptions,
): Promise<string | null> {
  const {
    thumbnailsDir,
    force = false,
    fileType = "pdf",
    logPrefix = "[DocumentProcessing]",
  } = options;

  try {
    if (!fs.existsSync(thumbnailsDir)) {
      fs.mkdirSync(thumbnailsDir, { recursive: true });
    }

    if (!force) {
      const existingPath = findThumbnailByHash(thumbnailsDir, fileHash);
      if (existingPath) {
        console.log(`${logPrefix} Found existing thumbnail: ${existingPath}`);
        return existingPath;
      }
    }

    if (force) {
      const existingFiles = fs.readdirSync(thumbnailsDir);
      for (const file of existingFiles) {
        if (
          file.startsWith(`${fileHash}-`) &&
          THUMBNAIL_EXTENSIONS.includes(path.extname(file).toLowerCase())
        ) {
          fs.unlinkSync(path.join(thumbnailsDir, file));
          console.log(`${logPrefix} Deleted existing thumbnail: ${file}`);
        }
      }
    }

    if (fileType === "epub") {
      // The quick look misses covers the book declares in a less usual way.
      return await generateEpubThumbnail(filePath, fileHash, thumbnailsDir, logPrefix)
        ?? await (options.firstPage ? generateCoverThumbnail : generateCarriedThumbnail)(filePath, fileType, path.join(thumbnailsDir, `${fileHash}-thumb.webp`), logPrefix);
    }

    if (fileType === "cbz") {
      return await generateCbzThumbnail(filePath, fileHash, thumbnailsDir, logPrefix);
    }

    if (fileType === "azw3") {
      return await generateAzw3Thumbnail(filePath, fileHash, thumbnailsDir, logPrefix);
    }

    if (fileType !== "pdf") {
      return await generateCoverThumbnail(filePath, fileType, path.join(thumbnailsDir, `${fileHash}-thumb.webp`), logPrefix);
    }

    const actualExt = path.extname(filePath).toLowerCase();
    if (actualExt !== ".pdf") {
      const msg = `Skipping thumbnail: ${path.basename(filePath)} is not a PDF (got fileType=${fileType})`;
      options.onWarning?.(msg);
      console.warn(`${logPrefix} ${msg}`);
      return null;
    }

    const fd = fs.openSync(filePath, "r");
    const magic = Buffer.alloc(4);
    fs.readSync(fd, magic, 0, 4, 0);
    fs.closeSync(fd);
    if (magic.toString("ascii") !== "%PDF") {
      const msg = `File has .pdf extension but is not a valid PDF (magic bytes: ${magic.toString("hex")}): ${path.basename(filePath)}`;
      options.onWarning?.(msg);
      console.warn(`${logPrefix} ${msg}`);
      return null;
    }

    // The stored thumbnail is THUMB_WIDTH wide; rendering at ~3x that is
    // plenty for a sharp downscale without rasterizing a poster-sized page.
    const rendered = await renderPdfPageToPng(filePath, 1, {
      scale: 1.5,
      maxDimension: THUMB_WIDTH * 4,
    });
    const outputPath = path.join(thumbnailsDir, `${fileHash}-thumb.webp`);
    const sharp = require("sharp");
    await sharp(rendered.data)
      .resize(THUMB_WIDTH, undefined, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: THUMB_WEBP_QUALITY })
      .toFile(outputPath);
    console.log(`${logPrefix} Thumbnail generated: ${outputPath}`);
    return outputPath;
  } catch (error) {
    const msg = `Error generating thumbnail for ${path.basename(filePath)}`;
    options.onWarning?.(msg);
    console.warn(`${logPrefix} ${msg}: ${reasonOf(error)}`);
    return null;
  }
}

function readAzw3Records(buffer: Buffer): Buffer[] {
  const recordCount = buffer.readUInt16BE(76);
  const offsets = Array.from({ length: recordCount }, (_, index) => buffer.readUInt32BE(78 + index * 8));
  return offsets.map((offset, index) => {
    const nextOffset = index + 1 < offsets.length ? offsets[index + 1] : buffer.length;
    return buffer.subarray(offset, nextOffset);
  });
}

function readExthUInt(recordZero: Buffer, type: number): number | null {
  const mobiOffset = 16;
  const mobiHeaderLength = recordZero.readUInt32BE(mobiOffset + 4);
  const exthOffset = mobiOffset + mobiHeaderLength;
  if (recordZero.subarray(exthOffset, exthOffset + 4).toString("ascii") !== "EXTH") return null;
  const exthLength = recordZero.readUInt32BE(exthOffset + 4);
  let cursor = exthOffset + 12;
  const end = exthOffset + exthLength;
  while (cursor + 8 <= end) {
    const recordType = recordZero.readUInt32BE(cursor);
    const length = recordZero.readUInt32BE(cursor + 4);
    if (length < 8 || cursor + length > end) break;
    if (recordType === type && length >= 12) return recordZero.readUInt32BE(cursor + 8);
    cursor += length;
  }
  return null;
}

function isImageBuffer(buffer: Buffer) {
  return (
    (buffer[0] === 0xff && buffer[1] === 0xd8) ||
    (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) ||
    buffer.subarray(0, 6).toString("ascii") === "GIF87a" ||
    buffer.subarray(0, 6).toString("ascii") === "GIF89a"
  );
}

async function writeImageThumbnail(imageBuffer: Buffer, outputPath: string) {
  const sharp = require("sharp");
  await sharp(imageBuffer)
    .resize(THUMB_WIDTH, undefined, { fit: "inside", withoutEnlargement: true })
    .webp({ quality: THUMB_WEBP_QUALITY })
    .toFile(outputPath);
  return outputPath;
}

async function generateAzw3Thumbnail(
  filePath: string,
  fileHash: string,
  thumbnailsDir: string,
  logPrefix: string,
): Promise<string | null> {
  try {
    const buffer = fs.readFileSync(filePath);
    const records = readAzw3Records(buffer);
    const recordZero = records[0];
    const firstResourceRecord = recordZero.readUInt32BE(16 + 92);
    const coverOffset = readExthUInt(recordZero, 201);
    const candidates = typeof coverOffset === "number" && firstResourceRecord + coverOffset < records.length
      ? [records[firstResourceRecord + coverOffset]]
      : records.slice(Math.max(1, firstResourceRecord)).filter(isImageBuffer);
    const cover = candidates.find(isImageBuffer);
    if (!cover) return null;
    const outputPath = path.join(thumbnailsDir, `${fileHash}-thumb.webp`);
    return await writeImageThumbnail(cover, outputPath);
  } catch (error) {
    console.warn(`${logPrefix} Could not read a cover from ${path.basename(filePath)}: ${reasonOf(error)}`);
    return null;
  }
}

/**
 * Pages Word counted at the last save (docProps/app.xml), or an estimate from
 * the word count (about 300 words a page) when the writer did not store it.
 */
export async function getDocxPageCount(filePath: string): Promise<number | undefined> {
  try {
    const entries = new AdmZip(filePath).getEntries();
    const entry = (name: string) => entries.find((candidate) => candidate.entryName === name);
    const app = entry("docProps/app.xml")?.getData().toString("utf8") ?? "";
    const pages = Number(/<Pages>(\d+)<\/Pages>/.exec(app)?.[1]);
    if (Number.isFinite(pages) && pages > 0) return pages;
    const words = Number(/<Words>(\d+)<\/Words>/.exec(app)?.[1]);
    if (Number.isFinite(words) && words > 0) return Math.max(1, Math.round(words / 300));
    const documentXml = entry("word/document.xml")?.getData().toString("utf8");
    if (!documentXml) return undefined;
    const text = Array.from(documentXml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g), (match) => match[1]).join(" ");
    const count = text.split(/\s+/).filter(Boolean).length;
    return Math.max(1, Math.round(count / 300));
  } catch {
    return undefined;
  }
}

async function generateEpubThumbnail(
  filePath: string,
  fileHash: string,
  thumbnailsDir: string,
  logPrefix: string,
): Promise<string | null> {
  try {
    const zip = new AdmZip(filePath);
    const entries = zip.getEntries();

    const getEntry = (entryPath: string) =>
      entries.find((entry) => entry.entryName === entryPath);
    const normalizeZipPath = (entryPath: string) => entryPath.replace(/\\/g, "/");
    const joinZipPath = (basePath: string, relativePath: string) =>
      normalizeZipPath(path.posix.normalize(path.posix.join(basePath, relativePath)));

    let coverImage: ReturnType<AdmZip["getEntries"]>[number] | null | undefined = null;

    const containerEntry = getEntry("META-INF/container.xml");
    if (containerEntry) {
      const containerXml = containerEntry.getData().toString("utf8");
      const rootFileMatch = containerXml.match(/full-path="([^"]+)"/);
      const opfPath = rootFileMatch?.[1];
      const opfEntry = opfPath ? getEntry(opfPath) : undefined;

      if (opfEntry && opfPath) {
        const opfXml = opfEntry.getData().toString("utf8");
        const opfDir = opfPath.split("/").slice(0, -1).join("/");
        const metaCoverId = opfXml.match(/<meta[^>]+name=["']cover["'][^>]+content=["']([^"']+)["']/i)?.[1];
        const manifestItems = Array.from(opfXml.matchAll(/<item\b([^>]+)>/gi));

        const readAttr = (source: string, attr: string) =>
          source.match(new RegExp(`${attr}=["']([^"']+)["']`, "i"))?.[1];

        const coverItem = manifestItems.find((match) => {
          const attrs = match[1];
          const id = readAttr(attrs, "id");
          const properties = readAttr(attrs, "properties") || "";
          const href = readAttr(attrs, "href") || "";
          return (
            (metaCoverId && id === metaCoverId) ||
            properties.split(/\s+/).includes("cover-image") ||
            (/cover|front/i.test(href) && THUMBNAIL_EXTENSIONS.includes(path.extname(href).toLowerCase()))
          );
        });

        const href = coverItem ? readAttr(coverItem[1], "href") : undefined;
        if (href) {
          coverImage = getEntry(joinZipPath(opfDir, href));
        }
      }
    }

    const coverNames = ["cover.jpg", "cover.jpeg", "cover.png", "cover.webp"];
    for (const name of coverNames) {
      const found = entries.find((entry) =>
        entry.entryName.toLowerCase().endsWith(name),
      );
      if (found) {
        coverImage = found;
        break;
      }
    }

    if (!coverImage) {
      const imageEntries = entries.filter((entry) => {
        const name = entry.entryName.toLowerCase();
        return THUMBNAIL_EXTENSIONS.some((ext) => name.endsWith(ext)) &&
          (name.includes("cover") || name.includes("front"));
      });
      if (imageEntries.length > 0) {
        coverImage = imageEntries[0];
      }
    }

    if (!coverImage) {
      const anyImage = entries.find((entry) => {
        const name = entry.entryName.toLowerCase();
        return THUMBNAIL_EXTENSIONS.some((ext) => name.endsWith(ext));
      });
      if (anyImage) {
        coverImage = anyImage;
      }
    }

    if (!coverImage) {
      return null;
    }

    const outputPath = path.join(thumbnailsDir, `${fileHash}-thumb.webp`);
    const sharp = require("sharp");
    await sharp(coverImage.getData())
      .resize(THUMB_WIDTH, undefined, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: THUMB_WEBP_QUALITY })
      .toFile(outputPath);

    console.log(`${logPrefix} Generated EPUB thumbnail: ${outputPath}`);
    return outputPath;
  } catch {
    // The caller looks again in another way, and says it when that fails too.
    return null;
  }
}

async function generateCbzThumbnail(
  filePath: string,
  fileHash: string,
  thumbnailsDir: string,
  logPrefix: string,
): Promise<string | null> {
  try {
    const firstImage = await extractFirstCbzImage(filePath);
    if (!firstImage) {
      return null;
    }

    const outputPath = path.join(thumbnailsDir, `${fileHash}-thumb.webp`);
    return await writeImageThumbnail(Buffer.from(firstImage.data), outputPath);
  } catch (error) {
    console.warn(`${logPrefix} Could not read a cover from ${path.basename(filePath)}: ${reasonOf(error)}`);
    return null;
  }
}
