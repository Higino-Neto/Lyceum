import type { EditableBookMetadata } from "./book-file-metadata";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import AdmZip from "adm-zip";
import { PDFDocument } from "pdf-lib";
import { extractFirstCbzImage, inspectCbzPageCount, parseCbzBuffer } from "../../src/lib/lyceum/importers/cbzImporter";
import { renderPdfPageToPng } from "./pdf-page-renderer";

const require = createRequire(import.meta.url);

export const THUMBNAIL_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp"];
export const THUMB_WIDTH = 160;
const THUMB_WEBP_QUALITY = 72;

export type BookFileType = "pdf" | "epub" | "cbz" | "azw3" | "kfx" | "docx";

export interface PdfMetadata {
  title?: string;
  author?: string;
  subject?: string;
  keywords?: string;
  creator?: string;
  producer?: string;
  creationDate?: string;
  modificationDate?: string;
}

export interface EpubMetadata {
  title?: string;
  author?: string;
  producer?: string;
  creationDate?: string;
}

/** Every field embedded in the book file, plus the legacy aliases older callers read. */
export type EmbeddedBookMetadata = EditableBookMetadata & {
  /** @deprecated alias of `publisher`. */
  producer?: string;
  /** @deprecated alias of `publishDate`. */
  creationDate?: string;
};

export async function extractBookMetadata(
  filePath: string,
  fileType: string | null | undefined,
): Promise<EmbeddedBookMetadata | null> {
  const { readBookMetadataFromFile } = await import("./book-file-metadata");
  const fields = await readBookMetadataFromFile(filePath, fileType);
  if (Object.keys(fields).length === 0) return null;
  return { ...fields, producer: fields.publisher, creationDate: fields.publishDate };
}

/** Strips the legacy aliases so the result can be stored as a metadata patch. */
export function toStoredMetadata(metadata: EmbeddedBookMetadata): EditableBookMetadata {
  const fields: EmbeddedBookMetadata = { ...metadata };
  delete fields.producer;
  delete fields.creationDate;
  return fields;
}

export interface GenerateThumbnailOptions {
  thumbnailsDir: string;
  force?: boolean;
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

          metadata.title = getStr("Title");
          metadata.author = getStr("Author");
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
    throw new Error(`CBZ invalido: ${detail}`);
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

/** File names the app itself writes, checked before falling back to a directory scan. */
const KNOWN_THUMBNAIL_SUFFIXES = ["-thumb.webp", "-thumb.jpg", "-thumb.png", "-1.jpg", "-1.png"];

export function findThumbnailByHash(thumbnailsDir: string, fileHash: string): string | null {
  // Fast path: this runs once per visible cover (thumb:// protocol), so avoid
  // listing a folder that can hold thousands of files.
  for (const suffix of KNOWN_THUMBNAIL_SUFFIXES) {
    const candidate = path.join(thumbnailsDir, `${fileHash}${suffix}`);
    if (fs.existsSync(candidate)) return candidate;
  }

  if (!fs.existsSync(thumbnailsDir)) {
    return null;
  }

  const files = fs.readdirSync(thumbnailsDir);
  const matchingFile = files.find(
    (file) =>
      file.startsWith(`${fileHash}-`) &&
      THUMBNAIL_EXTENSIONS.includes(path.extname(file).toLowerCase()),
  );

  return matchingFile ? path.join(thumbnailsDir, matchingFile) : null;
}

/**
 * Deletes cover thumbnails no record points to any more. Thumbnails are keyed
 * by file hash, so editing a file (new hash), removing a book or a USB cache
 * entry ageing out used to leave the old image behind forever. Recent files
 * are kept so a thumbnail being generated right now is never raced.
 */
export async function pruneOrphanThumbnails(options: {
  thumbnailsDir: string;
  referencedPaths: Iterable<string | null | undefined>;
  minAgeMs?: number;
  now?: number;
}): Promise<{ removed: number; freedBytes: number; kept: number }> {
  const minAgeMs = options.minAgeMs ?? 24 * 60 * 60 * 1000;
  const now = options.now ?? Date.now();
  // Entries are file paths, or "<hash>-*" to keep every thumbnail of a hash.
  const referenced = new Set<string>();
  const referencedHashes = new Set<string>();
  for (const entry of options.referencedPaths) {
    if (!entry) continue;
    if (entry.endsWith("-*")) referencedHashes.add(entry.slice(0, -2));
    else referenced.add(path.basename(entry));
  }

  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(options.thumbnailsDir, { withFileTypes: true });
  } catch {
    return { removed: 0, freedBytes: 0, kept: 0 };
  }

  let removed = 0;
  let freedBytes = 0;
  let kept = 0;
  for (const entry of entries) {
    if (!entry.isFile() || !THUMBNAIL_EXTENSIONS.includes(path.extname(entry.name).toLowerCase())) continue;
    const hashPrefix = entry.name.slice(0, entry.name.indexOf("-"));
    if (referenced.has(entry.name) || (hashPrefix && referencedHashes.has(hashPrefix))) {
      kept += 1;
      continue;
    }
    const filePath = path.join(options.thumbnailsDir, entry.name);
    try {
      const stats = await fs.promises.stat(filePath);
      if (now - stats.mtimeMs < minAgeMs) {
        kept += 1;
        continue;
      }
      await fs.promises.unlink(filePath);
      removed += 1;
      freedBytes += stats.size;
    } catch {
      // Already gone or locked: try again on the next run.
    }
  }
  return { removed, freedBytes, kept };
}

export function isPdfMagicBytesValid(filePath: string): boolean {
  try {
    const fd = fs.openSync(filePath, "r");
    const magic = Buffer.alloc(4);
    fs.readSync(fd, magic, 0, 4, 0);
    fs.closeSync(fd);
    return magic.toString("ascii") === "%PDF";
  } catch {
    return false;
  }
}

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
      return await generateEpubThumbnail(filePath, fileHash, thumbnailsDir, logPrefix);
    }

    if (fileType === "cbz") {
      return await generateCbzThumbnail(filePath, fileHash, thumbnailsDir, logPrefix);
    }

    if (fileType === "azw3") {
      return await generateAzw3Thumbnail(filePath, fileHash, thumbnailsDir, logPrefix);
    }

    if (fileType === "kfx") {
      return await generateKfxThumbnail(filePath, fileHash, thumbnailsDir, logPrefix);
    }

    if (fileType === "docx") {
      return await generateDocxThumbnail(filePath, fileHash, thumbnailsDir, logPrefix);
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
    console.error(`${logPrefix} ${msg}:`, error);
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
    console.error(`${logPrefix} Error generating AZW3 thumbnail:`, error);
    return null;
  }
}

function findKfxlibRoot() {
  const appRoot = process.env.APP_ROOT;
  const candidates = [
    process.env.LYCEUM_KFXLIB_PATH,
    process.env.LYCEUM_KFX_OUTPUT_PLUGIN,
    appRoot && !appRoot.includes("app.asar")
      ? path.join(appRoot, ".tmp", "calibre-kfx-output")
      : undefined,
  ].filter((candidate): candidate is string => Boolean(candidate));
  return candidates.map((candidate) => path.resolve(candidate)).find((candidate) =>
    fs.existsSync(path.join(candidate, "kfxlib", "yj_book.py")),
  );
}

async function generateKfxThumbnail(
  filePath: string,
  fileHash: string,
  thumbnailsDir: string,
  logPrefix: string,
): Promise<string | null> {
  const kfxlibRoot = findKfxlibRoot();
  if (!kfxlibRoot) {
    console.error(`${logPrefix} kfxlib not found for KFX thumbnail extraction`);
    return null;
  }
  try {
    const { execFile } = await import("node:child_process");
    const { promisify } = await import("node:util");
    const execFileAsync = promisify(execFile);
    const workspace = await fs.promises.mkdtemp(path.join(os.tmpdir(), "lyceum-kfx-thumb-"));
    const outputImage = path.join(workspace, "cover.bin");
    const scriptPath = path.join(workspace, "extract-cover.py");
    await fs.promises.writeFile(scriptPath, String.raw`
import json, sys, types
payload=json.loads(sys.argv[1])
calibre=types.ModuleType("calibre")
constants=types.ModuleType("calibre.constants")
constants.config_dir=payload["configDir"]
sys.modules.setdefault("calibre", calibre)
sys.modules["calibre.constants"]=constants
sys.path.insert(0, payload["kfxlibRoot"])
from kfxlib import YJ_Book
book=YJ_Book(payload["inputPath"])
book.decode_book()
md=book.get_yj_metadata_from_book()
if md.cover_image_data:
    with open(payload["outputImage"], "wb") as out:
        out.write(md.cover_image_data[1])
`);
    await fs.promises.mkdir(path.join(workspace, "config"), { recursive: true });
    await execFileAsync(process.env.LYCEUM_PYTHON || "python", [scriptPath, JSON.stringify({
      inputPath: filePath,
      outputImage,
      configDir: path.join(workspace, "config"),
      kfxlibRoot,
    })], { timeout: 10 * 60 * 1000, windowsHide: true });
    if (!fs.existsSync(outputImage)) return null;
    const outputPath = path.join(thumbnailsDir, `${fileHash}-thumb.webp`);
    return await writeImageThumbnail(fs.readFileSync(outputImage), outputPath);
  } catch (error) {
    console.error(`${logPrefix} Error generating KFX thumbnail:`, error);
    return null;
  }
}

/**
 * Word's own preview (docProps/thumbnail, saved with "Save thumbnail"), or a
 * large picture that opens the document (a real cover). A picture found
 * after the text starts is usually a logo or a figure, so the book keeps the
 * typographic cover instead.
 */
export async function findDocxCoverImage(filePath: string): Promise<Buffer | null> {
  const zip = new AdmZip(filePath);
  const entries = zip.getEntries();
  const entry = (name: string) => entries.find((candidate) => candidate.entryName === name)
    ?? entries.find((candidate) => candidate.entryName.toLowerCase() === name.toLowerCase()) ?? null;
  for (const name of ["docProps/thumbnail.jpeg", "docProps/thumbnail.jpg", "docProps/thumbnail.png"]) {
    const found = entry(name);
    if (found) return found.getData();
  }
  const documentEntry = entry("word/document.xml");
  if (!documentEntry) return null;
  // The first ~200 KB are plenty to reach the first picture of a cover page.
  const xml = documentEntry.getData().subarray(0, 200_000).toString("utf8");
  const picture = /<a:blip\b[^>]*\br:embed="([^"]+)"|<v:imagedata\b[^>]*\br:id="([^"]+)"/.exec(xml);
  if (!picture) return null;
  const textBefore = Array.from(xml.slice(0, picture.index).matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g), (match) => match[1]).join("");
  if (textBefore.replace(/\s+/g, "").length > 120) return null;
  const relId = picture[1] ?? picture[2];
  const rels = entry("word/_rels/document.xml.rels")?.getData().toString("utf8") ?? "";
  const relationship = new RegExp(`<Relationship\\b[^>]*\\bId="${relId.replace(/[^\w-]/g, "")}"[^>]*>`).exec(rels)?.[0];
  const target = relationship?.match(/Target="([^"]+)"/)?.[1];
  if (!relationship || !target || /TargetMode="External"/.test(relationship)) return null;
  const mediaPath = target.startsWith("/") ? target.slice(1) : path.posix.normalize(path.posix.join("word", target));
  const media = entry(mediaPath);
  if (!media || !/\.(png|jpe?g|gif|webp|bmp)$/i.test(media.entryName)) return null;
  const data = media.getData();
  try {
    const sharp = require("sharp");
    const { width = 0, height = 0 } = await sharp(data).metadata();
    // A cover is big and taller than wide (or close to it).
    if (width < 300 || height < 300 || height < width * 0.9) return null;
  } catch {
    return null;
  }
  return data;
}

async function generateDocxThumbnail(
  filePath: string,
  fileHash: string,
  thumbnailsDir: string,
  logPrefix: string,
): Promise<string | null> {
  try {
    const image = await findDocxCoverImage(filePath);
    if (!image) {
      console.log(`${logPrefix} No cover image in DOCX: ${path.basename(filePath)}`);
      return null;
    }
    const outputPath = path.join(thumbnailsDir, `${fileHash}-thumb.webp`);
    const sharp = require("sharp");
    await sharp(image)
      .resize(THUMB_WIDTH, undefined, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: THUMB_WEBP_QUALITY })
      .toFile(outputPath);
    return outputPath;
  } catch (error) {
    console.warn(`${logPrefix} Could not create a DOCX thumbnail for ${path.basename(filePath)}:`, error);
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
            /cover|front/i.test(href)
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
      console.log(`${logPrefix} No cover image found in EPUB`);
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
  } catch (error) {
    console.error(`${logPrefix} Error generating EPUB thumbnail:`, error);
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
      console.log(`${logPrefix} No image found in CBZ`);
      return null;
    }

    const outputPath = path.join(thumbnailsDir, `${fileHash}-thumb.webp`);
    return await writeImageThumbnail(Buffer.from(firstImage.data), outputPath);
  } catch (error) {
    console.error(`${logPrefix} Error generating CBZ thumbnail:`, error);
    return null;
  }
}
