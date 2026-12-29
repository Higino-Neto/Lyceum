import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import AdmZip from "adm-zip";
import { PDFDict, PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from "pdf-lib";
import {
  buildXmpPacket,
  clean,
  isManagedXmp,
  compactMetadata,
  readComicInfo,
  readOpfMetadata,
  readAttr,
  readXmpMetadata,
  sanitizePdfFields,
  normalizeIsbn,
  splitAuthors,
  splitSubjects,
  writeComicInfo,
  writeOpfMetadata,
  type BookFileMetadataFields,
} from "./formats";
import { findKfxlibRoot, KFXLIB_PYTHON_PRELUDE } from "../kfx/kfxlibBridge";
import { METADATA_READABLE_FORMATS } from "./capabilities";
import { joinTags, splitTags } from "../../../core/library/valueLists";

const require = createRequire(import.meta.url);
const execFileAsync = promisify(execFile);

export type EditableBookMetadata = BookFileMetadataFields;

export interface FileMetadataUpdateResult {
  success: boolean;
  warnings: string[];
  error?: string;
}

type TextField = { [K in keyof EditableBookMetadata]-?: NonNullable<EditableBookMetadata[K]> extends string ? K : never }[keyof EditableBookMetadata];

function metadataValue(metadata: EditableBookMetadata, key: TextField) {
  return clean(metadata[key]);
}

async function atomicWrite(filePath: string, data: Buffer | Uint8Array) {
  const tempPath = `${filePath}.lyceum-tmp`;
  try {
    await fs.promises.writeFile(tempPath, Buffer.from(data));
    const mode = (await fs.promises.stat(filePath).catch(() => null))?.mode;
    if (mode !== undefined) await fs.promises.chmod(tempPath, mode).catch(() => undefined);
    await fs.promises.rename(tempPath, filePath);
  } catch (error) {
    await fs.promises.rm(tempPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

function readPdfXmp(pdfDoc: PDFDocument): string | undefined {
  try {
    const metadata = pdfDoc.catalog.lookup(PDFName.of("Metadata"));
    if (metadata instanceof PDFRawStream) return Buffer.from(decodePDFRawStream(metadata).decode()).toString("utf8");
  } catch {
    // A broken XMP stream is ignored: the Info dictionary is still usable.
  }
  return undefined;
}

function readPdfInfo(pdfDoc: PDFDocument) {
  const safe = (read: () => string | undefined) => {
    try {
      return clean(read());
    } catch {
      return undefined;
    }
  };
  return {
    title: safe(() => pdfDoc.getTitle()),
    author: safe(() => pdfDoc.getAuthor()),
    description: safe(() => pdfDoc.getSubject()),
    subject: safe(() => pdfDoc.getKeywords()),
    producer: safe(() => pdfDoc.getProducer()),
    creator: safe(() => pdfDoc.getCreator()),
  };
}

/** Properties of other programs (rights, history...) in the old packet: they stay. */
async function foreignXmp(xmp: string): Promise<string | undefined> {
  try {
    const { nodeXmlParser, nodeXmlSerializer } = await import("../importers/docxImporter");
    const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
    const document = nodeXmlParser()(xmp.replace(/<\?xpacket[^>]*\?>/g, "").trim());
    const kept: string[] = [];
    for (const description of Array.from(document.getElementsByTagNameNS(RDF, "Description"))) {
      if (description.parentElement?.namespaceURI !== RDF || description.parentElement.localName !== "RDF") continue;
      for (const child of Array.from(description.children)) if (isManagedXmp(child.nodeName)) child.remove();
      for (const attribute of Array.from(description.attributes)) if (isManagedXmp(attribute.name)) description.removeAttributeNode(attribute);
      const own = Array.from(description.attributes).some((attribute) => attribute.namespaceURI !== RDF && !attribute.name.startsWith("xmlns"));
      if (description.children.length > 0 || own) kept.push(nodeXmlSerializer()(description as unknown as Document));
    }
    return kept.join("\n") || undefined;
  } catch {
    // A broken packet has nothing worth keeping.
    return undefined;
  }
}

async function updatePdfMetadata(filePath: string, metadata: EditableBookMetadata, options: MetadataWriteOptions = {}): Promise<FileMetadataUpdateResult> {
  const pdfDoc = await PDFDocument.load(await fs.promises.readFile(filePath), { ignoreEncryption: true, updateMetadata: false });
  if (pdfDoc.isEncrypted) {
    return { success: false, warnings: [], error: "PDF protegido por senha: os metadados nao podem ser gravados no arquivo." };
  }

  const title = metadataValue(metadata, "title");
  const author = metadataValue(metadata, "author");
  const description = metadataValue(metadata, "description");
  const subjects = splitSubjects(metadata.subject);
  const language = metadataValue(metadata, "language");
  const previousXmp = readPdfXmp(pdfDoc);
  const previous = previousXmp ? readXmpMetadata(previousXmp) : {};
  const info = readPdfInfo(pdfDoc);

  // Standard Info dictionary: read by every PDF viewer.
  if (title) pdfDoc.setTitle(title, { showInWindowTitleBar: true });
  if (author) pdfDoc.setAuthor(author);
  if (description) pdfDoc.setSubject(description);
  // As one text: pdf-lib joins a list with spaces, which fuses the tags.
  if (subjects.length > 0) pdfDoc.setKeywords([joinTags(subjects)]);
  if (language) pdfDoc.setLanguage(language);
  // An explicit empty string clears the Info entry (undefined leaves it alone).
  const infoRef = pdfDoc.context.trailerInfo.Info;
  const infoDict = infoRef ? pdfDoc.context.lookupMaybe(infoRef, PDFDict) : undefined;
  const clearInfo: Array<[keyof EditableBookMetadata, string]> = [["title", "Title"], ["author", "Author"], ["description", "Subject"], ["subject", "Keywords"]];
  for (const [field, key] of clearInfo) {
    if (metadata[field] === "") infoDict?.delete(PDFName.of(key));
  }
  if (metadata.language === "") pdfDoc.catalog.delete(PDFName.of("Lang"));
  if (options.producer) {
    pdfDoc.setProducer(options.producer);
    pdfDoc.setCreator(options.producer);
  }
  pdfDoc.setModificationDate(new Date());

  // XMP packet: carries the fields the Info dictionary has no slot for
  // (publisher, ISBN, series, sort keys...).
  const xmp = buildXmpPacket({
    ...metadata,
    producer: options.producer ?? info.producer,
    creatorTool: options.producer ?? info.creator,
    pdfaPart: previous.pdfaPart,
    pdfaConformance: previous.pdfaConformance,
    rating: metadata.rating ?? previous.rating,
    foreign: previousXmp ? await foreignXmp(previousXmp) : undefined,
  });
  // XMP must be UTF-8: pdf-lib would encode a JS string as Latin-1.
  const stream = pdfDoc.context.stream(new Uint8Array(Buffer.from(xmp, "utf8")), { Type: "Metadata", Subtype: "XML" });
  pdfDoc.catalog.set(PDFName.of("Metadata"), pdfDoc.context.register(stream));

  await atomicWrite(filePath, await pdfDoc.save({ useObjectStreams: false }));
  return { success: true, warnings: [] };
}

function findOpfEntry(zip: AdmZip) {
  const entries = zip.getEntries();
  const container = entries.find((entry) => entry.entryName === "META-INF/container.xml");
  const rootFile = container?.getData().toString("utf8").match(/full-path\s*=\s*["']([^"']+)["']/)?.[1];
  return entries.find((entry) => entry.entryName === rootFile)
    || entries.find((entry) => entry.entryName.toLowerCase().endsWith(".opf"));
}

async function updateEpubMetadata(filePath: string, metadata: EditableBookMetadata): Promise<FileMetadataUpdateResult> {
  const zip = new AdmZip(filePath);
  const opfEntry = findOpfEntry(zip);
  if (!opfEntry) return { success: false, warnings: [], error: "OPF do EPUB nao encontrado." };

  // Obfuscated fonts are keyed by the package identifier: changing it breaks them.
  const keepIdentifier = zip.getEntries().some((entry) => entry.entryName === "META-INF/encryption.xml");
  const opf = writeOpfMetadata(
    opfEntry.getData().toString("utf8"),
    keepIdentifier ? { ...metadata, identifier: undefined } : metadata,
  );
  zip.updateFile(opfEntry.entryName, Buffer.from(opf, "utf8"));
  await atomicWrite(filePath, zip.toBuffer());
  return { success: true, warnings: [] };
}

function findComicInfoEntry(zip: AdmZip) {
  return zip.getEntries().find((entry) => !entry.entryName.endsWith("/") && entry.entryName.toLowerCase() === "comicinfo.xml")
    || zip.getEntries().find((entry) => !entry.entryName.endsWith("/") && path.posix.basename(entry.entryName).toLowerCase() === "comicinfo.xml");
}

async function updateCbzMetadata(filePath: string, metadata: EditableBookMetadata): Promise<FileMetadataUpdateResult> {
  const zip = new AdmZip(filePath);
  const entry = findComicInfoEntry(zip);
  const xml = writeComicInfo(entry?.getData().toString("utf8"), metadata);
  if (entry) zip.updateFile(entry.entryName, Buffer.from(xml, "utf8"));
  else zip.addFile("ComicInfo.xml", Buffer.from(xml, "utf8"));
  await atomicWrite(filePath, zip.toBuffer());
  const unsupported = [metadataValue(metadata, "identifier") && "identificador", metadataValue(metadata, "asin") && "ASIN"].filter(Boolean);
  return {
    success: true,
    warnings: unsupported.length ? [`ComicInfo.xml nao possui campo para ${unsupported.join(" e ")}; mantido apenas na biblioteca.`] : [],
  };
}

interface PalmDbData {
  buffer: Buffer;
  records: Buffer[];
  attributes: number[];
}

function readPalmDb(filePath: string): PalmDbData {
  const buffer = fs.readFileSync(filePath);
  const recordCount = buffer.readUInt16BE(76);
  const offsets = Array.from({ length: recordCount }, (_, index) => buffer.readUInt32BE(78 + index * 8));
  const attributes = Array.from({ length: recordCount }, (_, index) => buffer.readUInt32BE(82 + index * 8));
  const records = offsets.map((offset, index) => {
    const nextOffset = index + 1 < offsets.length ? offsets[index + 1] : buffer.length;
    return buffer.subarray(offset, nextOffset);
  });
  return { buffer, records, attributes };
}

function buildPalmDb(original: PalmDbData, records: Buffer[], attributes: number[]) {
  const headerLength = 78 + records.length * 8;
  const header = Buffer.alloc(headerLength);
  original.buffer.copy(header, 0, 0, 78);
  header.writeUInt16BE(records.length, 76);

  let offset = headerLength;
  for (let index = 0; index < records.length; index += 1) {
    header.writeUInt32BE(offset, 78 + index * 8);
    header.writeUInt32BE(attributes[index] ?? index, 82 + index * 8);
    offset += records[index].length;
  }

  return Buffer.concat([header, ...records]);
}

/** MOBI text encoding from the header: 65001 = UTF-8, 1252 = Windows-1252. */
function mobiTextEncoding(recordZero: Buffer): "utf8" | "cp1252" {
  try {
    return recordZero.readUInt32BE(16 + 12) === 1252 ? "cp1252" : "utf8";
  } catch {
    return "utf8";
  }
}

function decodeMobiText(bytes: Buffer, encoding: "utf8" | "cp1252") {
  return encoding === "cp1252" ? new TextDecoder("windows-1252").decode(bytes) : bytes.toString("utf8");
}

/** Windows-1252 has no encoder in Node: map back from the decoder's table, "?" for the rest. */
let cp1252Table: Map<string, number> | null = null;
function encodeMobiText(value: string, encoding: "utf8" | "cp1252") {
  if (encoding === "utf8") return Buffer.from(value, "utf8");
  if (!cp1252Table) {
    cp1252Table = new Map();
    const decoder = new TextDecoder("windows-1252");
    for (let byte = 0; byte < 256; byte += 1) cp1252Table.set(decoder.decode(Uint8Array.of(byte)), byte);
  }
  return Buffer.from(Array.from(value.normalize("NFC"), (char) => cp1252Table!.get(char) ?? 0x3f));
}

function parseExth(recordZero: Buffer) {
  const mobiOffset = 16;
  if (recordZero.subarray(mobiOffset, mobiOffset + 4).toString("ascii") !== "MOBI") {
    throw new Error("Cabecalho MOBI nao encontrado.");
  }
  const mobiHeaderLength = recordZero.readUInt32BE(mobiOffset + 4);
  const exthOffset = mobiOffset + mobiHeaderLength;
  const hasExth = recordZero.subarray(exthOffset, exthOffset + 4).toString("ascii") === "EXTH";
  const records: Array<{ type: number; payload: Buffer }> = [];
  if (!hasExth) return { mobiOffset, exthOffset, exthLength: 0, records, hasExth };
  const exthLength = recordZero.readUInt32BE(exthOffset + 4);
  let cursor = exthOffset + 12;
  const end = exthOffset + exthLength;
  while (cursor + 8 <= end) {
    const type = recordZero.readUInt32BE(cursor);
    const length = recordZero.readUInt32BE(cursor + 4);
    if (length < 8 || cursor + length > end) break;
    records.push({ type, payload: Buffer.from(recordZero.subarray(cursor + 8, cursor + length)) });
    cursor += length;
  }
  return { mobiOffset, exthOffset, exthLength, records, hasExth };
}

function exthUInt(records: Array<{ type: number; payload: Buffer }>, type: number): number | undefined {
  const record = records.find((entry) => entry.type === type);
  return record && record.payload.length >= 4 ? record.payload.readUInt32BE(0) : undefined;
}

/** Record index of the KF8 header in a joint MOBI 6 + KF8 file, if any. */
function kf8BoundaryRecord(records: Buffer[]): number | undefined {
  const boundary = exthUInt(parseExth(records[0]!).records, 121);
  if (boundary === undefined || boundary === 0xffffffff || boundary <= 0 || boundary >= records.length) return undefined;
  const header = records[boundary]!;
  return header.subarray(16, 20).toString("ascii") === "MOBI" ? boundary : undefined;
}

function readMobiFullName(recordZero: Buffer) {
  try {
    const offset = recordZero.readUInt32BE(16 + 68);
    const length = recordZero.readUInt32BE(16 + 72);
    if (!length || offset + length > recordZero.length) return undefined;
    return clean(decodeMobiText(recordZero.subarray(offset, offset + length), mobiTextEncoding(recordZero)));
  } catch {
    return undefined;
  }
}

function readAzw3Metadata(filePath: string): EditableBookMetadata {
  const palm = readPalmDb(filePath);
  const boundary = kf8BoundaryRecord(palm.records);
  // Joint files carry the same metadata twice; the KF8 copy is the one current readers use.
  const recordZero = boundary !== undefined ? palm.records[boundary]! : palm.records[0]!;
  const encoding = mobiTextEncoding(recordZero);
  const { records } = parseExth(recordZero);
  const strings = (type: number) => records
    .filter((record) => record.type === type)
    .map((record) => clean(decodeMobiText(record.payload, encoding)))
    .filter((value): value is string => Boolean(value));
  const first = (type: number) => strings(type)[0];
  const authors = strings(100);
  const subjects = strings(105);
  return {
    title: first(503) || readMobiFullName(recordZero),
    author: authors.length ? authors.join(" & ") : undefined,
    publisher: first(101),
    description: first(103),
    isbn: normalizeIsbn(first(104)) || first(104),
    subject: joinTags(subjects) || undefined,
    publishDate: first(106),
    identifier: first(112),
    asin: first(113) || first(504),
    language: first(524),
  };
}

/** Cover image of a MOBI/AZW3 file: first image record + EXTH 201 offset. */
function readMobiCover(filePath: string): { data: Buffer; mediaType: string } | null {
  const palm = readPalmDb(filePath);
  const recordZero = palm.records[0]!;
  const { records } = parseExth(recordZero);
  const firstImage = recordZero.readUInt32BE(16 + 92);
  const coverOffset = exthUInt(records, 201);
  if (coverOffset === undefined || coverOffset === 0xffffffff || firstImage === 0xffffffff) return null;
  const record = palm.records[firstImage + coverOffset];
  if (!record) return null;
  const mediaType = imageMediaTypeFromBytes(record);
  return mediaType ? { data: Buffer.from(record), mediaType } : null;
}

export function imageMediaTypeFromBytes(bytes: Uint8Array): string | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return "image/gif";
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45) return "image/webp";
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) return "image/bmp";
  return null;
}

function exthStringRecord(type: number, value: string | undefined, encoding: "utf8" | "cp1252" = "utf8") {
  return value ? { type, payload: encodeMobiText(value, encoding) } : null;
}

function exthUIntRecord(type: number, value: number | undefined) {
  if (value === undefined || value < 0) return null;
  const payload = Buffer.alloc(4);
  payload.writeUInt32BE(value, 0);
  return { type, payload };
}

function buildExth(records: Array<{ type: number; payload: Buffer }>) {
  const body = Buffer.concat(records.map((record) => {
    const header = Buffer.alloc(8);
    header.writeUInt32BE(record.type, 0);
    header.writeUInt32BE(record.payload.length + 8, 4);
    return Buffer.concat([header, record.payload]);
  }));
  const length = 12 + body.length;
  const padding = (4 - (length % 4)) % 4;
  const header = Buffer.alloc(12);
  header.write("EXTH", 0, "ascii");
  header.writeUInt32BE(length + padding, 4);
  header.writeUInt32BE(records.length, 8);
  return Buffer.concat([header, body, Buffer.alloc(padding)]);
}

const NULL_INDEX = 0xffffffff;

/**
 * Fixes MOBI header fields older Lyceum builds wrote wrongly: an orthographic
 * index of 0 (makes the Kindle treat the book as a dictionary) and a DRM count
 * of 0xFFFFFFFF.
 */
function repairOldLyceumHeader(header: Buffer, mobiOffset: number) {
  if (header.length >= mobiOffset + 28 && header.readUInt32BE(mobiOffset + 24) === 0) {
    header.writeUInt32BE(NULL_INDEX, mobiOffset + 24);
  }
  if (header.length >= mobiOffset + 160 && header.readUInt32BE(mobiOffset + 156) === NULL_INDEX) {
    header.writeUInt32BE(0, mobiOffset + 156);
  }
}

function rebuildRecordZeroWithExth(recordZero: Buffer, metadata: EditableBookMetadata, coverOffset?: number, thumbnailOffset?: number) {
  const parsed = parseExth(recordZero);
  // EXTH record types (MobileRead wiki): 100 author, 101 publisher, 103 description,
  // 104 ISBN, 105 subject (repeatable), 106 publishing date, 112 source identifier,
  // 113/504 ASIN, 201/202 cover/thumbnail offsets, 503 updated title, 524 language.
  const replaceTypes = new Set([100, 101, 103, 104, 105, 106, 112, 113, 201, 202, 503, 504, 524]);
  // Older Lyceum builds wrote these types with the wrong meaning (115 = sample
  // flag, 118/119 = price, 110/111/114 ...), which breaks opening on Kindle.
  const writtenByOldLyceum = parsed.records.some((record) => record.type === 112 && record.payload.toString("utf8") === "lyceum");
  const legacyMisusedTypes = new Set([102, 107, 110, 111, 114, 115, 118, 119, 121]);
  const kept = parsed.records.filter((record) => (
    !replaceTypes.has(record.type) && !(writtenByOldLyceum && legacyMisusedTypes.has(record.type))
  ));
  const previous = (type: number) => parsed.records.filter((record) => record.type === type);
  const keepOffset = (type: number, value: number | undefined) =>
    value !== undefined ? [exthUIntRecord(type, value)] : previous(type);
  const asin = metadataValue(metadata, "asin");
  const isbn = normalizeIsbn(metadata.isbn) || metadataValue(metadata, "isbn");
  const encoding = mobiTextEncoding(recordZero);
  const text = (type: number, value: string | undefined) => exthStringRecord(type, value, encoding);
  const nextRecords = [
    ...kept,
    ...splitAuthors(metadata.author).map((author) => text(100, author)),
    text(101, metadataValue(metadata, "publisher")),
    text(103, metadataValue(metadata, "description")),
    text(104, isbn),
    ...splitSubjects(metadata.subject).map((subject) => text(105, subject)),
    text(106, metadataValue(metadata, "publishDate")),
    text(112, metadataValue(metadata, "identifier")),
    text(113, asin),
    text(504, asin),
    ...keepOffset(201, coverOffset),
    ...keepOffset(202, thumbnailOffset),
    text(503, metadataValue(metadata, "title")),
    text(524, metadataValue(metadata, "language")),
  ].filter((record): record is { type: number; payload: Buffer } => Boolean(record));
  const exth = buildExth(nextRecords.sort((a, b) => a.type - b.type));
  const fullName = encodeMobiText(metadataValue(metadata, "title") || readMobiFullName(recordZero) || "Untitled", encoding);
  const prefix = Buffer.from(recordZero.subarray(0, parsed.exthOffset));
  if (writtenByOldLyceum) repairOldLyceumHeader(prefix, parsed.mobiOffset);
  // EXTH-present flag (MOBI header offset 0x70), for files that had none.
  if (!parsed.hasExth && prefix.length >= parsed.mobiOffset + 0x74) {
    prefix.writeUInt32BE(prefix.readUInt32BE(parsed.mobiOffset + 0x70) | 0x40, parsed.mobiOffset + 0x70);
  }
  const rebuilt = Buffer.concat([prefix, exth, fullName, Buffer.from([0, 0])]);
  const padded = Buffer.concat([rebuilt, Buffer.alloc((4 - (rebuilt.length % 4)) % 4)]);
  padded.writeUInt32BE(parsed.exthOffset + exth.length, parsed.mobiOffset + 68);
  padded.writeUInt32BE(fullName.length, parsed.mobiOffset + 72);
  return padded;
}

async function updateAzw3Metadata(filePath: string, metadata: EditableBookMetadata): Promise<FileMetadataUpdateResult> {
  const palm = readPalmDb(filePath);
  const records = [...palm.records];
  const boundary = kf8BoundaryRecord(records);
  records[0] = rebuildRecordZeroWithExth(records[0], metadata);
  // Joint MOBI 6 + KF8 files: the KF8 header has its own EXTH copy.
  if (boundary !== undefined) records[boundary] = rebuildRecordZeroWithExth(records[boundary]!, metadata);
  await atomicWrite(filePath, buildPalmDb(palm, records, palm.attributes));
  return { success: true, warnings: [] };
}

async function imageToJpegBuffer(imagePath: string, width: number) {
  const sharp = require("sharp");
  return sharp(imagePath)
    .resize(width, undefined, { fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 88 })
    .toBuffer();
}

export async function writeThumbnailFile(imagePath: string, outputPath: string) {
  const sharp = require("sharp");
  await fs.promises.mkdir(path.dirname(outputPath), { recursive: true });
  await sharp(imagePath)
    .resize(300, undefined, { fit: "inside", withoutEnlargement: true })
    .webp({ quality: 85 })
    .toFile(outputPath);
}

export async function writeCoverImageFile(imagePath: string | Buffer, outputPath: string) {
  const sharp = require("sharp");
  await fs.promises.mkdir(path.dirname(outputPath), { recursive: true });
  await sharp(imagePath)
    .rotate()
    .resize(1800, 2400, { fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 90 })
    .toFile(outputPath);
}

const COVER_FORMATS: Readonly<Record<string, "jpeg" | "png" | "webp" | "gif">> = { "image/jpeg": "jpeg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" };

async function setEpubCover(filePath: string, imagePath: string, metadata: EditableBookMetadata): Promise<FileMetadataUpdateResult> {
  const zip = new AdmZip(filePath);
  const opfEntry = findOpfEntry(zip);
  if (!opfEntry) return { success: false, warnings: [], error: "OPF do EPUB nao encontrado." };
  const opfDir = path.posix.dirname(opfEntry.entryName);
  const imageExt = path.extname(imagePath).toLowerCase() === ".png" ? ".png" : ".jpg";
  const mediaType = imageExt === ".png" ? "image/png" : "image/jpeg";
  const coverHref = `images/lyceum-cover${imageExt}`;
  const coverPath = path.posix.join(opfDir === "." ? "" : opfDir, coverHref);
  let opf = opfEntry.getData().toString("utf8");
  // The picture the cover page shows takes the new one, in its own format: the page changes with it.
  const existing = findEpubCover(zip);
  const format = existing && COVER_FORMATS[existing.mediaType];
  if (existing && format) {
    const { default: sharp } = await import("sharp");
    zip.updateFile(existing.entry.entryName, await sharp(imagePath).toFormat(format, format === "jpeg" ? { quality: 90 } : {}).toBuffer());
  } else {
    zip.addFile(coverPath, fs.readFileSync(imagePath));
    opf = opf
      .replace(/(<(?:opf:)?item\b[^>]*\bproperties\s*=\s*["'][^"']*)\bcover-image\b\s*/gi, "$1")
      .replace(/<\/((?:opf:)?manifest)>/i, `    <item id="lyceum-cover-image" href="${coverHref}" media-type="${mediaType}" properties="cover-image" />\n  </$1>`);
    const coverMeta = /<meta\b(?=[^>]*\bname\s*=\s*["']cover["'])[^>]*\/?>/i;
    const node = `<meta name="cover" content="lyceum-cover-image"/>`;
    opf = coverMeta.test(opf) ? opf.replace(coverMeta, node) : opf.replace(/<\/((?:opf:)?metadata)>/i, `  ${node}\n  </$1>`);
  }
  zip.updateFile(opfEntry.entryName, Buffer.from(opf, "utf8"));
  await atomicWrite(filePath, zip.toBuffer());
  await updateEpubMetadata(filePath, metadata);
  return { success: true, warnings: [] };
}

/** Fields of the MOBI header that point to records, besides the ones that differ between MOBI 6 and KF8. */
const RECORD_POINTERS = [80, 112, 120, 200, 208, 224, 244, 248, 252, 256, 260];
const STRUCTURAL_RECORDS = ["FDST", "FLIS", "FCIS", "SRCS", "DATP", "CMET", "BOUN"];
/** What comes after the pictures and fonts of a MOBI. */
const isStructuralRecord = (record: Buffer) =>
  STRUCTURAL_RECORDS.includes(record.toString("latin1", 0, 4)) || (record.length >= 4 && record.readUInt32BE(0) === 0xe98e0d0a);

async function setAzw3Cover(filePath: string, imagePath: string, metadata: EditableBookMetadata): Promise<FileMetadataUpdateResult> {
  const palm = readPalmDb(filePath);
  const cover = await imageToJpegBuffer(imagePath, 1600);
  const thumbnail = await imageToJpegBuffer(imagePath, 300);
  const records = [...palm.records];
  const attributes = [...palm.attributes];
  const recordZero = records[0];
  const boundary = kf8BoundaryRecord(records);
  const exthRecords = parseExth(recordZero).records;
  const firstImage = recordZero.readUInt32BE(16 + 92);
  const coverOffset = exthUInt(exthRecords, 201);
  const thumbOffset = exthUInt(exthRecords, 202);
  const valid = (offset: number | undefined) => offset !== undefined && offset !== 0xffffffff && firstImage !== 0xffffffff
    && firstImage + offset < records.length && imageMediaTypeFromBytes(records[firstImage + offset]!) !== null;
  if (valid(coverOffset)) {
    // Replace the existing image records in place: no record moves, so every
    // index (KF8 boundary, resources, fragments) stays valid.
    records[firstImage + coverOffset!] = cover;
    if (valid(thumbOffset) && thumbOffset !== coverOffset) records[firstImage + thumbOffset!] = thumbnail;
    records[0] = rebuildRecordZeroWithExth(records[0], metadata);
    if (boundary !== undefined) records[boundary] = rebuildRecordZeroWithExth(records[boundary]!, metadata);
    await atomicWrite(filePath, buildPalmDb(palm, records, attributes));
    return { success: true, warnings: [] };
  }
  if (boundary !== undefined) {
    return { success: false, warnings: [], error: "Este MOBI duplo (MOBI 6 + KF8) nao tem capa; adicionar uma exigiria reindexar o arquivo. Converta para AZW3 antes." };
  }
  // After the resources the book has: its text counts them from the first one.
  const hasResources = firstImage !== NULL_INDEX && firstImage > 0 && firstImage < records.length;
  const afterText = recordZero.readUInt16BE(8) + 1;
  const start = hasResources ? firstImage : afterText;
  const next = records.findIndex((record, index) => index >= start && isStructuralRecord(record));
  const insertIndex = next < 0 ? records.length : next;
  records.splice(insertIndex, 0, cover, thumbnail);
  attributes.splice(insertIndex, 0, 0, 0);

  const updatedZero = Buffer.from(recordZero);
  for (const offset of RECORD_POINTERS) {
    if (offset + 4 > 16 + recordZero.readUInt32BE(20)) continue;
    const value = updatedZero.readUInt32BE(offset);
    if (value !== NULL_INDEX && value >= insertIndex && value < records.length) updatedZero.writeUInt32BE(value + 2, offset);
  }
  // KF8 points to its FDST here; MOBI 6 keeps the first and last records of the content.
  if (recordZero.readUInt32BE(36) >= 8) {
    const fdst = updatedZero.readUInt32BE(192);
    if (fdst !== NULL_INDEX && fdst >= insertIndex) updatedZero.writeUInt32BE(fdst + 2, 192);
  } else if (updatedZero.readUInt16BE(194) >= insertIndex - 1 && updatedZero.readUInt16BE(194) !== 0xffff) {
    updatedZero.writeUInt16BE(updatedZero.readUInt16BE(194) + 2, 194);
  }
  if (!hasResources) updatedZero.writeUInt32BE(insertIndex, 16 + 92);
  const first = hasResources ? firstImage : insertIndex;
  records[0] = rebuildRecordZeroWithExth(updatedZero, metadata, insertIndex - first, insertIndex - first + 1);
  await atomicWrite(filePath, buildPalmDb(palm, records, attributes));
  return { success: true, warnings: [] };
}

async function runKfxBridge(filePath: string, metadata: EditableBookMetadata, imagePath?: string): Promise<FileMetadataUpdateResult> {
  const kfxlibRoot = findKfxlibRoot(undefined, [process.env.APP_ROOT]);
  if (!kfxlibRoot) {
    return { success: false, warnings: [], error: "kfxlib nao encontrado para editar KFX. Defina LYCEUM_KFXLIB_PATH." };
  }
  const workspace = await fs.promises.mkdtemp(path.join(os.tmpdir(), "lyceum-kfx-edit-"));
  const outputPath = path.join(workspace, "book.kfx");
  const scriptPath = path.join(workspace, "edit-kfx.py");
  const script = String.raw`
import json, sys, types, traceback
payload = json.loads(sys.argv[1])
${KFXLIB_PYTHON_PRELUDE}
from kfxlib import YJ_Book, YJ_Metadata, file_write_binary
def author_sort(value): return value
try:
    meta = payload.get("metadata") or {}
    md = YJ_Metadata(author_sort_fn=author_sort, replace_existing_authors_with_sort=True)
    md.title = meta.get("title") or None
    md.authors = [name.strip() for name in (meta.get("author") or "").replace(";", "&").split("&") if name.strip()]
    md.asin = meta.get("asin") or meta.get("identifier") or True
    md.cde_content_type = "EBOK"
    md.description = meta.get("description") or None
    md.language = meta.get("language") or None
    md.publisher = meta.get("publisher") or None
    md.issue_date = meta.get("publishDate") or None
    if payload.get("imagePath"):
        with open(payload["imagePath"], "rb") as image:
            md.cover_image_data = ("jpeg", image.read())
    book = YJ_Book(payload["inputPath"])
    book.decode_book(set_metadata=md)
    file_write_binary(payload["outputPath"], book.convert_to_single_kfx())
    print(json.dumps({"success": True}))
except Exception as exc:
    print(json.dumps({"success": False, "error": str(exc), "traceback": traceback.format_exc()}))
    sys.exit(1)
`;
  await fs.promises.writeFile(scriptPath, script, "utf8");
  const payload = {
    inputPath: filePath,
    outputPath,
    configDir: path.join(workspace, "config"),
    kfxlibRoot,
    metadata,
    imagePath,
  };
  await fs.promises.mkdir(payload.configDir, { recursive: true });
  const command = process.env.LYCEUM_PYTHON || "python";
  const { stdout, stderr } = await execFileAsync(command, [scriptPath, JSON.stringify(payload)], {
    timeout: 10 * 60 * 1000,
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
  });
  const failed = stdout.split(/\r?\n/).find((line) => line.includes('"success": false'));
  if (failed) return { success: false, warnings: [stderr].filter(Boolean), error: failed };
  await atomicWrite(filePath, fs.readFileSync(outputPath));
  return {
    success: true,
    warnings: [stdout, stderr].join("\n").split(/\r?\n/).filter((line) => line.trim() && !line.includes('"success": true')),
  };
}

export interface MetadataWriteOptions {
  /** PDF only: replace the Producer/Creator entries (set when Lyceum generated the file). */
  producer?: string;
}

export async function writeBookMetadataToFile(
  filePath: string,
  fileType: string | null | undefined,
  metadata: EditableBookMetadata,
  options: MetadataWriteOptions = {},
): Promise<FileMetadataUpdateResult> {
  const type = (fileType || path.extname(filePath).slice(1)).toLowerCase();
  if (type === "pdf") return updatePdfMetadata(filePath, metadata, options);
  if (type === "epub") return updateEpubMetadata(filePath, metadata);
  if (MOBI_FAMILY.has(type)) return updateAzw3Metadata(filePath, metadata);
  if (type === "cbz") return updateCbzMetadata(filePath, metadata);
  if (type === "kfx") return runKfxBridge(filePath, metadata);
  if (type === "docx") return updateDocxMetadata(filePath, metadata);
  if (type === "fb2") return updateFb2Metadata(filePath, metadata);
  return { success: false, warnings: [], error: `Edicao de metadados nao suportada para ${type.toUpperCase()}.` };
}

/** Word keeps title, author, etc. in docProps/core.xml inside the zip. */
function tagsAsKeywords(value: string | undefined): string[] | undefined {
  if (value === undefined) return undefined;
  return splitTags(value);
}

async function updateDocxMetadata(filePath: string, metadata: EditableBookMetadata): Promise<FileMetadataUpdateResult> {
  const [{ writeDocxCoreMetadata }, { nodeXmlParser, nodeXmlSerializer }] = await Promise.all([
    import("../docx"),
    import("../importers/docxImporter"),
  ]);
  const updated = await writeDocxCoreMetadata(await fs.promises.readFile(filePath), nodeXmlParser(), nodeXmlSerializer(), {
    // An empty text clears the field; undefined leaves it alone.
    title: metadata.title,
    author: metadata.author,
    description: metadata.description,
    // Tags are Word's "Keywords" (cp:keywords), which is also what the reader
    // returns; dc:subject is a free-text field and is left alone.
    keywords: tagsAsKeywords(metadata.subject),
    language: metadata.language,
  });
  await atomicWrite(filePath, updated);
  return { success: true, warnings: [] };
}

async function docxFieldsFromFile(filePath: string): Promise<EditableBookMetadata> {
  const [{ readDocxMetadata }, { nodeXmlParser }] = await Promise.all([
    import("../docx"),
    import("../importers/docxImporter"),
  ]);
  const metadata = await readDocxMetadata(await fs.promises.readFile(filePath), nodeXmlParser());
  return {
    title: metadata.title,
    author: metadata.author,
    description: metadata.description,
    subject: metadata.keywords?.length ? joinTags(metadata.keywords) : metadata.subject,
    language: metadata.language,
    publishDate: metadata.created?.slice(0, 10),
    publisher: metadata.company,
  };
}

function epubFieldsFromFile(filePath: string): EditableBookMetadata {
  const opfEntry = findOpfEntry(new AdmZip(filePath));
  return opfEntry ? readOpfMetadata(opfEntry.getData().toString("utf8")) : {};
}

function cbzFieldsFromFile(filePath: string): EditableBookMetadata {
  const entry = findComicInfoEntry(new AdmZip(filePath));
  return entry ? readComicInfo(entry.getData().toString("utf8")) : {};
}

async function pdfFieldsFromFile(filePath: string): Promise<EditableBookMetadata> {
  const pdfDoc = await PDFDocument.load(await fs.promises.readFile(filePath), { ignoreEncryption: true, updateMetadata: false });
  const info = readPdfInfo(pdfDoc);
  const xmp = readPdfXmp(pdfDoc);
  const fromXmp = xmp ? compactMetadata(readXmpMetadata(xmp)) : {};
  delete (fromXmp as { pdfaPart?: string }).pdfaPart;
  delete (fromXmp as { pdfaConformance?: string }).pdfaConformance;
  // Older builds wrote the keywords fused by spaces; the XMP packet has them apart.
  const words = (value: string | undefined) => (value ?? "").replace(/[\s,;]+/g, " ").trim();
  const keywords = fromXmp.subject && words(fromXmp.subject) === words(info.subject) ? fromXmp.subject : info.subject;
  // The Info dictionary is what viewers edit most often, so it wins over XMP.
  return sanitizePdfFields({
    ...fromXmp,
    ...compactMetadata({
      title: info.title,
      author: info.author,
      description: info.description,
      subject: keywords,
    }),
  });
}

/** MOBI-container formats whose metadata lives in EXTH records. */
const MOBI_FAMILY = new Set(["azw3", "mobi", "azw", "prc"]);

async function fb2FieldsFromFile(filePath: string): Promise<EditableBookMetadata> {
  const { loadFb2File, readFb2MetadataXml } = await import("./fb2Metadata");
  return readFb2MetadataXml((await loadFb2File(filePath)).xml);
}

async function updateFb2Metadata(filePath: string, metadata: EditableBookMetadata): Promise<FileMetadataUpdateResult> {
  const { loadFb2File, saveFb2File, writeFb2MetadataXml } = await import("./fb2Metadata");
  const file = await loadFb2File(filePath);
  // FB2 has no slot for an empty value of these: undefined fields are left alone.
  await atomicWrite(filePath, await saveFb2File(file, writeFb2MetadataXml(file.xml, {
    title: metadata.title ?? "",
    author: metadata.author ?? "",
    description: metadata.description ?? "",
    subject: metadata.subject ?? "",
    publishDate: metadata.publishDate ?? "",
    language: metadata.language,
    series: metadata.series ?? "",
    seriesIndex: metadata.seriesIndex ?? "",
    publisher: metadata.publisher ?? "",
    isbn: metadata.isbn ?? "",
  })));
  return { success: true, warnings: [] };
}

async function kfxFieldsFromFile(filePath: string): Promise<EditableBookMetadata> {
  const { readKfxMetadata } = await import("../kfx/kfxMetadataReader");
  const metadata = readKfxMetadata(await fs.promises.readFile(filePath));
  return {
    title: metadata.title,
    author: metadata.authors?.length ? metadata.authors.join(" & ") : metadata.author,
    publisher: metadata.publisher,
    language: metadata.language,
    publishDate: metadata.publishDate,
    description: metadata.description,
    asin: metadata.asin,
  };
}

export {
  COVER_READABLE_FORMATS,
  COVER_WRITABLE_FORMATS,
  METADATA_READABLE_FORMATS,
  METADATA_WRITABLE_FORMATS,
} from "./capabilities";

/** Like {@link readBookMetadataFromFile} but throws on unreadable files and unsupported types. */
export async function readBookMetadataFromFileStrict(
  filePath: string,
  fileType: string | null | undefined,
): Promise<EditableBookMetadata> {
  const type = (fileType || path.extname(filePath).slice(1)).toLowerCase();
  if (type === "pdf") return compactMetadata(await pdfFieldsFromFile(filePath));
  if (type === "epub") return compactMetadata(epubFieldsFromFile(filePath));
  if (type === "cbz") return compactMetadata(cbzFieldsFromFile(filePath));
  if (MOBI_FAMILY.has(type)) return compactMetadata(readAzw3Metadata(filePath));
  if (type === "docx") return compactMetadata(await docxFieldsFromFile(filePath));
  if (type === "fb2") return compactMetadata(await fb2FieldsFromFile(filePath));
  if (type === "kfx") return compactMetadata(await kfxFieldsFromFile(filePath));
  throw new Error(`Leitura de metadados nao suportada para ${type.toUpperCase()}.`);
}

/**
 * Reads every metadata field embedded in a book file. Missing fields are
 * omitted (never blank) so callers can merge the result over stored values.
 */
export async function readBookMetadataFromFile(
  filePath: string,
  fileType: string | null | undefined,
): Promise<EditableBookMetadata> {
  const type = (fileType || path.extname(filePath).slice(1)).toLowerCase();
  if (!(METADATA_READABLE_FORMATS as readonly string[]).includes(type)) return {};
  try {
    return await readBookMetadataFromFileStrict(filePath, type);
  } catch (error) {
    console.warn(`[BookFileMetadata] Could not read embedded metadata from ${path.basename(filePath)}:`, error);
  }
  return {};
}

/** The picture an EPUB shows as its cover, however it was declared. */
function findEpubCover(zip: AdmZip): { entry: ReturnType<AdmZip["getEntries"]>[number]; mediaType: string } | null {
  const opfEntry = findOpfEntry(zip);
  if (!opfEntry) return null;
  const opf = opfEntry.getData().toString("utf8");
  const opfDir = path.posix.dirname(opfEntry.entryName);
  const items = Array.from(opf.matchAll(/<(?:opf:)?item\b([^>]*)>/gi)).map((match) => match[1]!);
  const coverId = opf.match(/<meta\b(?=[^>]*\bname\s*=\s*["']cover["'])[^>]*>/i)?.[0];
  const coverMetaId = coverId ? readAttr(coverId, "content") : undefined;
  const isImage = (attrs: string) => /^image\//i.test(readAttr(attrs, "media-type") || "");
  const candidates = [
    items.find((attrs) => (readAttr(attrs, "properties") || "").split(/\s+/).includes("cover-image")),
    coverMetaId ? items.find((attrs) => readAttr(attrs, "id") === coverMetaId && isImage(attrs)) : undefined,
    items.find((attrs) => isImage(attrs) && /cover/i.test(`${readAttr(attrs, "id")} ${readAttr(attrs, "href")}`)),
  ];
  for (const attrs of candidates) {
    const href = attrs ? readAttr(attrs, "href") : undefined;
    if (!href) continue;
    let decoded = href;
    try {
      decoded = decodeURIComponent(href);
    } catch {
      // keep the raw href
    }
    const entryName = path.posix.normalize(path.posix.join(opfDir === "." ? "" : opfDir, decoded));
    const entry = zip.getEntries().find((candidate) => candidate.entryName === entryName);
    if (entry) return { entry, mediaType: imageMediaTypeFromBytes(entry.getData()) || readAttr(attrs!, "media-type") || "image/jpeg" };
  }
  return null;
}

function epubCoverFromFile(filePath: string): { data: Buffer; mediaType: string } | null {
  const cover = findEpubCover(new AdmZip(filePath));
  return cover && { data: cover.entry.getData(), mediaType: cover.mediaType };
}

/**
 * The cover image embedded in a book file, or null when it has none. PDF
 * returns its first page rendered as PNG; CBZ its first page; DOCX its
 * preview or opening picture.
 */
export async function readBookCover(
  filePath: string,
  fileType: string | null | undefined,
): Promise<{ data: Buffer; mediaType: string } | null> {
  const type = (fileType || path.extname(filePath).slice(1)).toLowerCase();
  if (type === "epub") return epubCoverFromFile(filePath);
  if (MOBI_FAMILY.has(type)) return readMobiCover(filePath);
  if (type === "fb2") {
    const { loadFb2File, readFb2CoverXml } = await import("./fb2Metadata");
    return readFb2CoverXml((await loadFb2File(filePath)).xml);
  }
  if (type === "kfx") {
    const { readKfxMetadata } = await import("../kfx/kfxMetadataReader");
    const metadata = readKfxMetadata(await fs.promises.readFile(filePath));
    return metadata.coverImage ? { data: Buffer.from(metadata.coverImage), mediaType: metadata.coverMediaType || imageMediaTypeFromBytes(metadata.coverImage) || "image/jpeg" } : null;
  }
  if (type === "cbz") {
    const { extractFirstCbzImage } = await import("../importers/cbzImporter");
    const first = await extractFirstCbzImage(filePath);
    return first ? { data: Buffer.from(first.data), mediaType: first.mediaType } : null;
  }
  if (type === "docx") {
    const { findDocxCoverImage } = await import("../docx/coverImage");
    const data = await findDocxCoverImage(filePath);
    return data ? { data, mediaType: imageMediaTypeFromBytes(data) || "image/jpeg" } : null;
  }
  if (type === "pdf") {
    const { renderPdfPageToPng } = await import("../pdf/pageRenderer");
    const rendered = await renderPdfPageToPng(filePath, 1, { scale: 2, maxDimension: 2400 });
    return { data: rendered.data, mediaType: "image/png" };
  }
  throw new Error(`Extracao de capa nao suportada para ${type.toUpperCase()}.`);
}

export async function setBookCoverInFile(
  filePath: string,
  fileType: string | null | undefined,
  imagePath: string,
  metadata: EditableBookMetadata,
): Promise<FileMetadataUpdateResult> {
  const type = (fileType || path.extname(filePath).slice(1)).toLowerCase();
  if (type === "epub") return setEpubCover(filePath, imagePath, metadata);
  if (MOBI_FAMILY.has(type)) return setAzw3Cover(filePath, imagePath, metadata);
  if (type === "fb2") {
    const { loadFb2File, saveFb2File, writeFb2CoverXml } = await import("./fb2Metadata");
    const file = await loadFb2File(filePath);
    const jpeg = await imageToJpegBuffer(imagePath, 1600);
    await atomicWrite(filePath, await saveFb2File(file, writeFb2CoverXml(file.xml, jpeg, "image/jpeg")));
    return { success: true, warnings: [] };
  }
  if (type === "kfx") {
    const jpegPath = path.join(await fs.promises.mkdtemp(path.join(os.tmpdir(), "lyceum-kfx-cover-")), "cover.jpg");
    await fs.promises.writeFile(jpegPath, await imageToJpegBuffer(imagePath, 1600));
    return runKfxBridge(filePath, metadata, jpegPath);
  }
  return { success: false, warnings: [], error: `Capa embutida nao suportada para ${type.toUpperCase()}.` };
}
