import fs from "node:fs";
import { maxOf, pushAll } from "../arrays";

const PDB_HEADER_LENGTH = 78;
const PDB_RECORD_ENTRY_LENGTH = 8;
const PALMDOC_HEADER_LENGTH = 16;
const MOBI_HEADER_OFFSET = PALMDOC_HEADER_LENGTH;
const MOBI_VERSION_KF8 = 8;
const EXTH_PRESENT_FLAG = 0x40;
const MIN_AZW3_SIZE = 1024;
const EOF_MARKER = Buffer.from([0xe9, 0x8e, 0x0d, 0x0a]);
const NULL_INDEX = 0xffffffff;

export interface Azw3ValidationMetadata {
  fileSize: number;
  pdbName?: string;
  compression?: number;
  recordCount?: number;
  textLength?: number;
  textRecordCount?: number;
  mobiHeaderLength?: number;
  mobiVersion?: number;
  firstNonTextRecord?: number;
  firstResourceRecord?: number;
  fdstRecord?: number;
  fdstCount?: number;
  fcisRecord?: number;
  fcisCount?: number;
  flisRecord?: number;
  flisCount?: number;
  fullName?: string;
  hasExth?: boolean;
  exthRecordCount?: number;
  kf8Boundary?: number;
  coverImageOffset?: number;
  thumbnailImageOffset?: number;
  extraDataFlags?: number;
  estimatedLocationCount?: number;
  ncxIndexRecord?: number;
  fragmentIndexRecord?: number;
  skeletonIndexRecord?: number;
  datpRecord?: number;
  hasFdst?: boolean;
  hasFlis?: boolean;
  hasFcis?: boolean;
  hasDatp?: boolean;
  hasIndx?: boolean;
  hasSrcs?: boolean;
  hasEof?: boolean;
  decompressedTextLength?: number;
  rawInternalHrefCount?: number;
  kindlePositionLinkCount?: number;
  kindleEmbedReferenceCount?: number;
  imageResourceCount?: number;
  invalidImageResourceCount?: number;
}

export interface Azw3ValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  metadata: Azw3ValidationMetadata;
}

function asBuffer(input: Buffer | Uint8Array | ArrayBuffer): Buffer {
  if (Buffer.isBuffer(input)) return input;
  if (input instanceof ArrayBuffer) return Buffer.from(input);
  return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
}

function readAscii(buffer: Buffer, offset: number, length: number): string {
  if (offset < 0 || offset + length > buffer.length) return "";
  return buffer.toString("ascii", offset, offset + length);
}

function readUInt16BE(buffer: Buffer, offset: number): number {
  if (offset < 0 || offset + 2 > buffer.length) return 0;
  return buffer.readUInt16BE(offset);
}

function readUInt32BE(buffer: Buffer, offset: number): number {
  if (offset < 0 || offset + 4 > buffer.length) return 0;
  return buffer.readUInt32BE(offset);
}

function recordSlice(buffer: Buffer, offsets: number[], index: number): Buffer {
  const start = offsets[index] || 0;
  const end = index + 1 < offsets.length ? offsets[index + 1] : buffer.length;
  return buffer.subarray(start, end);
}

function startsWith(buffer: Buffer, marker: string): boolean {
  return readAscii(buffer, 0, marker.length) === marker;
}

function hasEofMarker(buffer: Buffer, offsets: number[]): boolean {
  if (buffer.length >= EOF_MARKER.length && buffer.subarray(buffer.length - EOF_MARKER.length).equals(EOF_MARKER)) {
    return true;
  }

  if (offsets.length === 0) return false;
  return recordSlice(buffer, offsets, offsets.length - 1).equals(EOF_MARKER);
}

function decodeTextPreview(buffer: Buffer, offsets: number[], firstNonTextRecord: number): string {
  if (offsets.length < 2) return "";
  const endRecord = Math.min(Math.max(firstNonTextRecord, 2), offsets.length - 1);
  const start = offsets[1];
  const end = offsets[endRecord] || Math.min(buffer.length, start + 32768);
  return buffer.subarray(start, Math.min(end, start + 32768)).toString("utf8");
}

function getSizeOfTrailingDataEntry(data: Buffer): number {
  let value = 0;
  for (const byte of data.subarray(Math.max(0, data.length - 4))) {
    if (byte & 0x80) value = 0;
    value = (value << 7) | (byte & 0x7f);
  }
  return value;
}

function trimExtraData(record: Buffer, extraDataFlags: number): Buffer {
  let data = record;
  let flags = extraDataFlags;
  const multibyte = flags & 1;

  while (flags > 1 && data.length > 0) {
    if (flags & 2) {
      const size = getSizeOfTrailingDataEntry(data);
      if (size <= 0 || size > data.length) break;
      data = data.subarray(0, data.length - size);
    }
    flags >>= 1;
  }

  if (multibyte && data.length > 0) {
    const size = (data[data.length - 1] & 3) + 1;
    if (size <= data.length) data = data.subarray(0, data.length - size);
  }

  return data;
}

function decompressPalmDoc(record: Buffer): Buffer {
  const out: number[] = [];
  for (let index = 0; index < record.length; index += 1) {
    const byte = record[index];

    if (byte >= 1 && byte <= 8) {
      const literal = record.subarray(index + 1, index + 1 + byte);
      pushAll(out, literal);
      index += byte;
    } else if (byte >= 0x80 && byte <= 0xbf && index + 1 < record.length) {
      const pair = (byte << 8) | record[index + 1];
      const distance = (pair >> 3) & 0x7ff;
      const length = (pair & 0x7) + 3;
      index += 1;

      for (let count = 0; count < length; count += 1) {
        const source = out.length - distance;
        out.push(source >= 0 ? out[source] : 0);
      }
    } else if (byte >= 0xc0) {
      out.push(0x20, byte ^ 0x80);
    } else {
      out.push(byte);
    }
  }

  return Buffer.from(out);
}

function decodeTextPreviewFromRecords(
  buffer: Buffer,
  offsets: number[],
  textRecordCount: number,
  compression: number,
  extraDataFlags: number,
): string {
  const records: Buffer[] = [];
  const count = Math.min(textRecordCount, Math.max(0, offsets.length - 1), 8);

  for (let index = 1; index <= count; index += 1) {
    const trimmed = trimExtraData(recordSlice(buffer, offsets, index), extraDataFlags);
    records.push(compression === 2 ? decompressPalmDoc(trimmed) : trimmed);
  }

  return Buffer.concat(records).subarray(0, 32768).toString("utf8");
}

function decodeTextRecords(
  buffer: Buffer,
  offsets: number[],
  textRecordCount: number,
  compression: number,
  extraDataFlags: number,
): Buffer {
  const records: Buffer[] = [];
  const count = Math.min(textRecordCount, Math.max(0, offsets.length - 1));

  for (let index = 1; index <= count; index += 1) {
    const trimmed = trimExtraData(recordSlice(buffer, offsets, index), extraDataFlags);
    records.push(compression === 2 ? decompressPalmDoc(trimmed) : trimmed);
  }

  return Buffer.concat(records);
}

export function validateAzw3Buffer(input: Buffer | Uint8Array | ArrayBuffer): Azw3ValidationResult {
  const buffer = asBuffer(input);
  const errors: string[] = [];
  const warnings: string[] = [];
  const metadata: Azw3ValidationMetadata = {
    fileSize: buffer.length,
    hasExth: false,
    hasFdst: false,
    hasFlis: false,
    hasFcis: false,
    hasDatp: false,
    hasIndx: false,
    hasSrcs: false,
    hasEof: false,
  };

  if (buffer.length < MIN_AZW3_SIZE) {
    errors.push(`Arquivo muito pequeno para AZW3/KF8 (${buffer.length} bytes).`);
  }

  metadata.pdbName = readAscii(buffer, 0, 32).replace(/\0+$/, "").trim();

  const databaseType = readAscii(buffer, 60, 4);
  const creator = readAscii(buffer, 64, 4);
  if (databaseType !== "BOOK" || creator !== "MOBI") {
    errors.push(`PalmDB invalido: esperado BOOK/MOBI, encontrado ${databaseType || "?"}/${creator || "?"}.`);
  }

  const recordCount = readUInt16BE(buffer, 76);
  metadata.recordCount = recordCount;
  if (recordCount < 4) {
    errors.push("Tabela PalmDB tem poucos registros para um AZW3/KF8 completo.");
  }

  const recordTableEnd = PDB_HEADER_LENGTH + recordCount * PDB_RECORD_ENTRY_LENGTH;
  if (recordTableEnd + 2 > buffer.length) {
    errors.push("Tabela de registros PalmDB truncada.");
    return { valid: false, errors, warnings, metadata };
  }

  const offsets: number[] = [];
  for (let index = 0; index < recordCount; index += 1) {
    const offset = readUInt32BE(buffer, PDB_HEADER_LENGTH + index * PDB_RECORD_ENTRY_LENGTH);
    offsets.push(offset);
    if (offset < recordTableEnd || offset >= buffer.length) {
      errors.push(`Registro PalmDB ${index} aponta para offset invalido (${offset}).`);
    }
    if (index > 0 && offset <= offsets[index - 1]) {
      errors.push(`Registro PalmDB ${index} nao esta em ordem crescente.`);
    }
  }

  const recordZeroOffset = offsets[0] || 0;
  const recordOneOffset = offsets[1] || buffer.length;
  if (recordOneOffset <= recordZeroOffset + MOBI_HEADER_OFFSET + 8) {
    errors.push("Registro zero PalmDOC/MOBI truncado.");
    return { valid: false, errors, warnings, metadata };
  }

  const mobiOffset = recordZeroOffset + MOBI_HEADER_OFFSET;
  if (readAscii(buffer, mobiOffset, 4) !== "MOBI") {
    errors.push("Registro zero nao contem cabecalho MOBI.");
    return { valid: false, errors, warnings, metadata };
  }

  const mobiHeaderLength = readUInt32BE(buffer, mobiOffset + 4);
  const mobiHeaderEnd = mobiOffset + mobiHeaderLength;
  metadata.mobiHeaderLength = mobiHeaderLength;
  if (mobiHeaderLength < 232 || mobiHeaderEnd > recordOneOffset) {
    errors.push(`Cabecalho MOBI invalido ou truncado (${mobiHeaderLength} bytes).`);
  }

  metadata.compression = readUInt16BE(buffer, recordZeroOffset);
  metadata.textLength = readUInt32BE(buffer, recordZeroOffset + 4);
  metadata.textRecordCount = readUInt16BE(buffer, recordZeroOffset + 8);
  metadata.mobiVersion = readUInt32BE(buffer, mobiOffset + 20);
  metadata.firstNonTextRecord = readUInt32BE(buffer, mobiOffset + 64);
  const fullNameOffset = readUInt32BE(buffer, mobiOffset + 68);
  const fullNameLength = readUInt32BE(buffer, mobiOffset + 72);
  const exthFlags = readUInt32BE(buffer, recordZeroOffset + 128);
  metadata.firstResourceRecord = readUInt32BE(buffer, mobiOffset + 92);
  metadata.fdstRecord = readUInt32BE(buffer, mobiOffset + 176);
  metadata.fdstCount = readUInt32BE(buffer, mobiOffset + 180);
  metadata.fcisRecord = readUInt32BE(buffer, mobiOffset + 184);
  metadata.fcisCount = readUInt32BE(buffer, mobiOffset + 188);
  metadata.flisRecord = readUInt32BE(buffer, mobiOffset + 192);
  metadata.flisCount = readUInt32BE(buffer, mobiOffset + 196);
  metadata.extraDataFlags = readUInt32BE(buffer, mobiOffset + 224);
  metadata.ncxIndexRecord = readUInt32BE(buffer, mobiOffset + 228);
  metadata.fragmentIndexRecord = readUInt32BE(buffer, mobiOffset + 232);
  metadata.skeletonIndexRecord = readUInt32BE(buffer, mobiOffset + 236);
  metadata.datpRecord = readUInt32BE(buffer, mobiOffset + 240);

  if (metadata.mobiVersion !== MOBI_VERSION_KF8) {
    errors.push(`MOBI version ${metadata.mobiVersion || 0} encontrada; AZW3/KF8 precisa ser MOBI 8.`);
  }

  if (metadata.compression !== 1 && metadata.compression !== 2) {
    errors.push(`Compressao PalmDOC nao suportada (${metadata.compression || 0}).`);
  }

  if (!metadata.textRecordCount || metadata.textRecordCount < 1) {
    errors.push("AZW3 sem registros de texto.");
  }
  metadata.estimatedLocationCount = metadata.textLength
    ? Math.max(1, Math.ceil(metadata.textLength / 128))
    : 0;

  if (metadata.firstNonTextRecord && metadata.textRecordCount && metadata.firstNonTextRecord <= metadata.textRecordCount) {
    errors.push("Primeiro registro nao textual aponta para dentro do fluxo de texto.");
  }

  if (!metadata.firstNonTextRecord || metadata.firstNonTextRecord >= recordCount) {
    errors.push("Primeiro registro nao textual fora da tabela PalmDB.");
  }

  if (
    metadata.fragmentIndexRecord !== undefined &&
    metadata.fragmentIndexRecord !== 0xffffffff &&
    metadata.firstNonTextRecord !== metadata.fragmentIndexRecord
  ) {
    errors.push("Primeiro registro nao textual precisa apontar para o indice de fragmentos KF8.");
  }

  if (!metadata.firstResourceRecord) {
    warnings.push("Primeiro registro de recurso aponta para zero; Kindles reais podem classificar indices KF8 como recursos.");
  } else if (metadata.firstResourceRecord === NULL_INDEX) {
    // Valid for KF8 files without image/font resources.
  } else if (metadata.firstResourceRecord < (metadata.firstNonTextRecord || 0) || metadata.firstResourceRecord >= recordCount) {
    errors.push("Primeiro registro de recurso fora da faixa PalmDB.");
  }

  if (fullNameOffset > 0 && fullNameLength > 0 && recordZeroOffset + fullNameOffset + fullNameLength <= recordOneOffset) {
    metadata.fullName = buffer.subarray(recordZeroOffset + fullNameOffset, recordZeroOffset + fullNameOffset + fullNameLength).toString("utf8");
  } else {
    warnings.push("Nome completo do livro ausente ou fora do registro zero.");
  }

  if ((exthFlags & EXTH_PRESENT_FLAG) === 0) {
    errors.push("Cabecalho EXTH ausente; metadados Kindle nao foram gravados.");
  } else if (readAscii(buffer, mobiHeaderEnd, 4) === "EXTH") {
    metadata.hasExth = true;
    const exthLength = readUInt32BE(buffer, mobiHeaderEnd + 4);
    metadata.exthRecordCount = readUInt32BE(buffer, mobiHeaderEnd + 8);
    if (exthLength < 12 || mobiHeaderEnd + exthLength > recordOneOffset) {
      errors.push(`Cabecalho EXTH truncado (${exthLength} bytes).`);
    } else {
      let cursor = mobiHeaderEnd + 12;
      for (let index = 0; index < (metadata.exthRecordCount || 0); index += 1) {
        const type = readUInt32BE(buffer, cursor);
        const length = readUInt32BE(buffer, cursor + 4);
        if (length < 8 || cursor + length > mobiHeaderEnd + exthLength) {
          errors.push(`Registro EXTH ${index} truncado ou com tamanho invalido (${length}).`);
          break;
        }
        if (length >= 12) {
          const value = readUInt32BE(buffer, cursor + 8);
          if (type === 121) metadata.kf8Boundary = value;
          if (type === 201) metadata.coverImageOffset = value;
          if (type === 202) metadata.thumbnailImageOffset = value;
        }
        cursor += length;
      }
      // EXTH 121 (KF8 boundary) only exists in joint MOBI/KF8 files.
      if (metadata.kf8Boundary !== undefined && metadata.kf8Boundary !== 0 && metadata.kf8Boundary !== NULL_INDEX) {
        errors.push(`EXTH 121 indica arquivo MOBI/KF8 combinado (${metadata.kf8Boundary}); esperado AZW3 KF8-only.`);
      }
    }
  } else {
    errors.push("Flag EXTH esta ativa, mas o registro EXTH nao foi encontrado apos o MOBI header.");
  }

  const nonTextStart = Math.min(Math.max(metadata.firstNonTextRecord || 1, 1), offsets.length);
  for (let index = nonTextStart; index < offsets.length; index += 1) {
    const record = recordSlice(buffer, offsets, index);
    metadata.hasFdst ||= startsWith(record, "FDST");
    metadata.hasFlis ||= startsWith(record, "FLIS");
    metadata.hasFcis ||= startsWith(record, "FCIS");
    metadata.hasDatp ||= startsWith(record, "DATP");
    metadata.hasIndx ||= startsWith(record, "INDX");
    metadata.hasSrcs ||= startsWith(record, "SRCS");
  }
  metadata.hasEof = hasEofMarker(buffer, offsets);

  const requireRecord = (label: string, index: number | undefined, count: number | undefined, magic: string) => {
    if (index === undefined || index === NULL_INDEX) {
      errors.push(`${label} nao declarado no cabecalho MOBI.`);
      return;
    }
    if (!count || count < 1) {
      errors.push(`${label} declarado com contagem invalida (${count || 0}).`);
    }
    if (index >= recordCount) {
      errors.push(`${label} aponta para registro fora da tabela PalmDB (${index}).`);
      return;
    }
    if (!startsWith(recordSlice(buffer, offsets, index), magic)) {
      errors.push(`${label} aponta para registro ${index}, mas ele nao comeca com ${magic}.`);
    }
  };

  requireRecord("FDST", metadata.fdstRecord, metadata.fdstCount, "FDST");
  requireRecord("FLIS", metadata.flisRecord, metadata.flisCount, "FLIS");
  requireRecord("FCIS", metadata.fcisRecord, metadata.fcisCount, "FCIS");

  if (!metadata.hasFdst) errors.push("Registro FDST ausente; fluxos KF8 nao foram declarados.");
  if (!metadata.hasFlis) errors.push("Registro FLIS ausente.");
  if (!metadata.hasFcis) errors.push("Registro FCIS ausente.");
  if (!metadata.hasDatp) warnings.push("Registro DATP ausente; alguns geradores AZW3 reais tambem omitem esse registro.");
  if (!metadata.hasIndx) errors.push("Registros INDX ausentes; indice KF8/NCX nao foi gravado.");
  if (!metadata.hasEof) errors.push("Marcador EOF MOBI ausente.");
  if (metadata.ncxIndexRecord !== undefined && metadata.ncxIndexRecord !== NULL_INDEX && ((metadata.extraDataFlags || 0) & 2) === 0) {
    warnings.push("Fluxo KF8 sem TBS nos registros de texto; Kindles reais podem calcular poucas locations ou progresso incorreto.");
  }
  const textPreview = decodeTextPreviewFromRecords(
    buffer,
    offsets,
    metadata.textRecordCount || 0,
    metadata.compression || 1,
    metadata.extraDataFlags || 0,
  ).toLowerCase() || decodeTextPreview(buffer, offsets, metadata.firstNonTextRecord || 0).toLowerCase();
  if (!textPreview.includes("<html") || !textPreview.includes("<body")) {
    errors.push("Fluxo de texto KF8 nao contem XHTML legivel no inicio do livro.");
  }
  const decompressedText = decodeTextRecords(
    buffer,
    offsets,
    metadata.textRecordCount || 0,
    metadata.compression || 1,
    metadata.extraDataFlags || 0,
  );
  metadata.decompressedTextLength = decompressedText.length;
  if (metadata.textLength !== undefined && decompressedText.length !== metadata.textLength) {
    errors.push(`Fluxo de texto descomprimido tem ${decompressedText.length} bytes; cabecalho declara ${metadata.textLength}.`);
  }
  const decompressedTextString = decompressedText.toString("utf8");
  metadata.rawInternalHrefCount = (
    decompressedTextString.match(/\bhref\s*=\s*["'](?:#|[^"']+\.(?:xhtml|html?)(?:#|["']))/gi) || []
  ).length;
  metadata.kindlePositionLinkCount = (
    decompressedTextString.match(/\bhref\s*=\s*["']kindle:pos:fid:/gi) || []
  ).length;
  // kindle:embed indices are base-32 (0-9, A-V), 1-based.
  const embedIndices = [...decompressedTextString.matchAll(/kindle:embed:([0-9A-V]+)/gi)]
    .map((match) => Number.parseInt(match[1], 32))
    .filter(Number.isFinite);
  metadata.kindleEmbedReferenceCount = embedIndices.length;

  const firstResource = metadata.firstResourceRecord;
  const resourceEnd = metadata.fdstRecord;
  if (firstResource !== undefined && firstResource !== NULL_INDEX && resourceEnd !== undefined && resourceEnd > firstResource) {
    metadata.imageResourceCount = resourceEnd - firstResource;
    let invalidImages = 0;
    for (let index = firstResource; index < resourceEnd; index += 1) {
      const record = recordSlice(buffer, offsets, index);
      const isJpeg = record.length >= 3 && record[0] === 0xff && record[1] === 0xd8 && record[2] === 0xff;
      const isPng = readAscii(record, 1, 3) === "PNG";
      const isGif = readAscii(record, 0, 3) === "GIF";
      const isFont = readAscii(record, 0, 4) === "FONT";
      if (!isJpeg && !isPng && !isGif && !isFont) invalidImages += 1;
    }
    metadata.invalidImageResourceCount = invalidImages;
    if (invalidImages) errors.push(`${invalidImages} registro(s) de imagem Kindle possuem assinatura invalida.`);
    const maxEmbed = embedIndices.length ? maxOf(embedIndices) : 0;
    if (maxEmbed > metadata.imageResourceCount) errors.push(`kindle:embed:${maxEmbed} aponta alem dos ${metadata.imageResourceCount} recursos de imagem.`);
    for (const [label, offset] of [["capa", metadata.coverImageOffset], ["thumbnail", metadata.thumbnailImageOffset]] as const) {
      if (offset !== undefined && offset >= metadata.imageResourceCount) errors.push(`Offset EXTH de ${label} fora dos recursos de imagem (${offset}).`);
    }
  } else {
    metadata.imageResourceCount = 0;
    metadata.invalidImageResourceCount = 0;
    if (embedIndices.length) errors.push("Fluxo KF8 contem kindle:embed, mas nao ha registros de imagem declarados.");
    if (metadata.coverImageOffset !== undefined || metadata.thumbnailImageOffset !== undefined) errors.push("EXTH declara capa/thumbnail sem registros de imagem.");
  }
  if (metadata.rawInternalHrefCount > 0) {
    warnings.push(`${metadata.rawInternalHrefCount} link(s) interno(s) XHTML permaneceram sem conversao para kindle:pos:fid.`);
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    metadata,
  };
}

export function validateAzw3File(filePath: string): Azw3ValidationResult {
  return validateAzw3Buffer(fs.readFileSync(filePath));
}

export function assertValidAzw3Buffer(input: Buffer | Uint8Array | ArrayBuffer): Azw3ValidationResult {
  const validation = validateAzw3Buffer(input);
  if (!validation.valid) {
    throw new Error(`AZW3 invalido: ${validation.errors.join("; ")}`);
  }
  return validation;
}

export function assertValidAzw3File(filePath: string): Azw3ValidationResult {
  const validation = validateAzw3File(filePath);
  if (!validation.valid) {
    throw new Error(`AZW3 invalido: ${validation.errors.join("; ")}`);
  }
  return validation;
}

export interface MobiBookText {
  /** Uncompressed text stream (the space APNX offsets live in). */
  text: Buffer;
  /** Length of the HTML flow; text after it (KF8 CSS flows) is not readable content. */
  htmlLength: number;
  pdbName: string;
  mobiVersion: number;
  asin?: string;
  cdeType?: string;
}

/**
 * Reads the uncompressed text of a MOBI 6 or KF8 (AZW3) book, plus the ids the
 * Kindle uses to pair an APNX sidecar. For joint MOBI/KF8 files the KF8 half is
 * used, since that is what current Kindles render. DRM-protected books throw.
 */
export function readMobiBookText(input: Buffer | Uint8Array | ArrayBuffer): MobiBookText {
  const buffer = asBuffer(input);
  if (readAscii(buffer, 60, 8) !== "BOOKMOBI") throw new Error("Arquivo nao e um livro MOBI/AZW3.");
  const pdbName = readAscii(buffer, 0, 32).replace(/\0[\s\S]*$/, "").trim();
  const recordCount = readUInt16BE(buffer, 76);
  const offsets: number[] = [];
  for (let index = 0; index < recordCount; index += 1) {
    offsets.push(readUInt32BE(buffer, PDB_HEADER_LENGTH + index * PDB_RECORD_ENTRY_LENGTH));
  }

  const parseHeader = (recordIndex: number) => {
    const recordZero = offsets[recordIndex] ?? 0;
    const recordEnd = offsets[recordIndex + 1] ?? buffer.length;
    const mobiOffset = recordZero + MOBI_HEADER_OFFSET;
    if (readAscii(buffer, mobiOffset, 4) !== "MOBI") throw new Error("Cabecalho MOBI ausente.");
    const headerLength = readUInt32BE(buffer, mobiOffset + 4);
    const exth = new Map<number, Buffer>();
    const exthStart = mobiOffset + headerLength;
    if ((readUInt32BE(buffer, recordZero + 128) & EXTH_PRESENT_FLAG) && readAscii(buffer, exthStart, 4) === "EXTH") {
      const exthLength = readUInt32BE(buffer, exthStart + 4);
      const count = readUInt32BE(buffer, exthStart + 8);
      let cursor = exthStart + 12;
      for (let index = 0; index < count; index += 1) {
        const type = readUInt32BE(buffer, cursor);
        const length = readUInt32BE(buffer, cursor + 4);
        if (length < 8 || cursor + length > Math.min(exthStart + exthLength, recordEnd)) break;
        if (!exth.has(type)) exth.set(type, buffer.subarray(cursor + 8, cursor + length));
        cursor += length;
      }
    }
    return {
      recordZero,
      compression: readUInt16BE(buffer, recordZero),
      textLength: readUInt32BE(buffer, recordZero + 4),
      textRecordCount: readUInt16BE(buffer, recordZero + 8),
      encryption: readUInt16BE(buffer, recordZero + 12),
      mobiVersion: readUInt32BE(buffer, mobiOffset + 20),
      extraDataFlags: headerLength >= 228 ? readUInt32BE(buffer, mobiOffset + 224) : 0,
      fdstRecord: headerLength >= 184 ? readUInt32BE(buffer, mobiOffset + 176) : NULL_INDEX,
      exth,
    };
  };

  let base = 0;
  let header = parseHeader(0);
  const boundary = header.exth.get(121);
  // Books this app used to write carry the mark without having the older half.
  if (boundary && boundary.length >= 4 && header.mobiVersion < 8) {
    const kf8Index = boundary.readUInt32BE(0);
    if (kf8Index !== NULL_INDEX && kf8Index > 0 && kf8Index < recordCount) {
      base = kf8Index;
      header = parseHeader(kf8Index);
    }
  }
  if (header.encryption !== 0) throw new Error("Livro protegido por DRM.");
  if (header.compression !== 1 && header.compression !== 2) {
    throw new Error(`Compressao nao suportada (${header.compression}).`);
  }

  const relativeOffsets = offsets.slice(base);
  const text = decodeTextRecords(
    buffer,
    relativeOffsets,
    header.textRecordCount,
    header.compression,
    header.extraDataFlags,
  ).subarray(0, header.textLength || undefined);

  let htmlLength = text.length;
  if (header.mobiVersion >= 8 && header.fdstRecord !== NULL_INDEX) {
    const fdst = recordSlice(buffer, relativeOffsets, header.fdstRecord);
    if (startsWith(fdst, "FDST") && readUInt32BE(fdst, 8) >= 1) {
      const firstEnd = readUInt32BE(fdst, 16);
      if (firstEnd > 0 && firstEnd <= text.length) htmlLength = firstEnd;
    }
  }

  const exthString = (type: number) => header.exth.get(type)?.toString("utf8").replace(/\0+$/, "").trim() || undefined;
  return {
    text,
    htmlLength,
    pdbName,
    mobiVersion: header.mobiVersion,
    asin: exthString(113) || exthString(504),
    cdeType: exthString(501),
  };
}
