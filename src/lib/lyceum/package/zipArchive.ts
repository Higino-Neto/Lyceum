/**
 * ZIP reading and writing for books on Node's own zlib, which runs outside
 * the JavaScript thread and several entries at a time.
 *
 * The reader covers the archives books really use (stored and deflated
 * entries, no encryption, no ZIP64). Anything else, damaged archives
 * included, falls back to JSZip, which keeps the recovery rules the importers
 * were tested with.
 */
import JSZip from "jszip";
import { promisify } from "node:util";
import zlib from "node:zlib";

const deflateRaw = promisify(zlib.deflateRaw) as (data: Uint8Array, options: zlib.ZlibOptions) => Promise<Buffer>;

const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_OF_DIRECTORY = 0x06054b50;
const UTF8_NAMES = 0x0800;

let crcTable: Uint32Array | undefined;

/** zlib.crc32 only exists from Node 20.15 / 22.2 on. */
function crc32(data: Uint8Array): number {
  const native = (zlib as unknown as { crc32?: (data: Uint8Array) => number }).crc32;
  if (native) return native(data);
  crcTable ??= Uint32Array.from({ length: 256 }, (_, index) => {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    return value >>> 0;
  });
  let crc = 0xffffffff;
  for (let index = 0; index < data.length; index += 1) crc = crcTable[(crc ^ data[index]!) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export interface ZipReader {
  /** File names in archive order (directories left out). */
  names: string[];
  read: (name: string) => Promise<Uint8Array | null>;
}

interface CentralEntry {
  method: number;
  compressedSize: number;
  size: number;
  headerOffset: number;
}

/** The central directory, or null when this is not a plain archive. */
function readCentralDirectory(buffer: Buffer): Map<string, CentralEntry> | null {
  const earliest = Math.max(0, buffer.length - 22 - 0xffff);
  let end = buffer.length - 22;
  while (end >= earliest && buffer.readUInt32LE(end) !== END_OF_DIRECTORY) end -= 1;
  if (end < earliest) return null;
  const count = buffer.readUInt16LE(end + 10);
  let offset = buffer.readUInt32LE(end + 16);
  // ZIP64, or data prepended to the archive.
  if (count === 0xffff || offset === 0xffffffff || offset + buffer.readUInt32LE(end + 12) !== end) return null;
  const entries = new Map<string, CentralEntry>();
  for (let index = 0; index < count; index += 1) {
    if (buffer.readUInt32LE(offset) !== CENTRAL_HEADER) return null;
    const flags = buffer.readUInt16LE(offset + 8);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const nameBytes = buffer.subarray(offset + 46, offset + 46 + nameLength);
    if (flags & 1 || (!(flags & UTF8_NAMES) && nameBytes.some((byte) => byte > 0x7f))) return null;
    const name = nameBytes.toString("utf8");
    const entry: CentralEntry = {
      method: buffer.readUInt16LE(offset + 10),
      compressedSize: buffer.readUInt32LE(offset + 20),
      size: buffer.readUInt32LE(offset + 24),
      headerOffset: buffer.readUInt32LE(offset + 42),
    };
    if ((entry.method !== 0 && entry.method !== 8) || entry.size === 0xffffffff) return null;
    // JSZip resolves "." and ".." in names; let it handle those.
    if (/(?:^|\/)\.\.?(?:\/|$)/.test(name)) return null;
    if (!name.endsWith("/")) entries.set(name, entry);
    offset += 46 + nameLength + buffer.readUInt16LE(offset + 30) + buffer.readUInt16LE(offset + 32);
  }
  return entries;
}

function asBuffer(input: Uint8Array | ArrayBuffer): Buffer {
  return input instanceof ArrayBuffer ? Buffer.from(input) : Buffer.from(input.buffer, input.byteOffset, input.byteLength);
}

export async function openZip(input: Uint8Array | ArrayBuffer): Promise<ZipReader> {
  const buffer = asBuffer(input);
  let entries: Map<string, CentralEntry> | null = null;
  try {
    entries = readCentralDirectory(buffer);
  } catch {
    // Truncated directory: JSZip reports it.
  }
  let fallback: Promise<JSZip> | undefined;
  const readWithJsZip = async (name: string) => {
    const zip = await (fallback ??= JSZip.loadAsync(buffer));
    return (await zip.file(name)?.async("uint8array")) ?? null;
  };
  if (!entries) {
    const zip = await (fallback = JSZip.loadAsync(buffer));
    return { names: Object.values(zip.files).filter((entry) => !entry.dir).map((entry) => entry.name), read: readWithJsZip };
  }
  const directory = entries;
  return {
    names: [...directory.keys()],
    read: async (name) => {
      const entry = directory.get(name);
      if (!entry) return null;
      try {
        const header = entry.headerOffset;
        if (buffer.readUInt32LE(header) !== LOCAL_HEADER) throw new Error("local header missing");
        const start = header + 30 + buffer.readUInt16LE(header + 26) + buffer.readUInt16LE(header + 28);
        const data = buffer.subarray(start, start + entry.compressedSize);
        if (data.length !== entry.compressedSize) throw new Error("entry truncated");
        // Entries are small (one chapter or image), so the synchronous call
        // beats a round trip through the thread pool.
        const plain = entry.method === 0 ? data : zlib.inflateRawSync(data, { maxOutputLength: Math.max(entry.size, 1) });
        if (plain.length !== entry.size) throw new Error("wrong entry size");
        return plain;
      } catch {
        return readWithJsZip(name);
      }
    },
  };
}

export interface ZipWriteEntry {
  name: string;
  data: string | Uint8Array;
  /** Keep the bytes as they are (the EPUB mimetype entry). */
  store?: boolean;
}

/** zlib uses the thread pool, which has four threads. */
const PARALLEL_DEFLATES = 4;

/** Writes an archive with the entries in the given order; a repeated name keeps the last one. */
export async function writeZip(input: ZipWriteEntry[], date = new Date()): Promise<Buffer> {
  const entries = [...new Map(input.map((entry) => [entry.name, entry])).values()];
  const packed = new Array<{ name: Buffer; data: Uint8Array; crc: number; size: number; method: number }>(entries.length);
  let next = 0;
  const work = async () => {
    while (next < entries.length) {
      const index = next;
      next += 1;
      const entry = entries[index]!;
      const plain = typeof entry.data === "string" ? Buffer.from(entry.data, "utf8") : entry.data;
      const deflated = entry.store || !plain.length ? null : await deflateRaw(plain, { level: 6 });
      const useDeflated = deflated !== null && deflated.length < plain.length;
      packed[index] = {
        name: Buffer.from(entry.name, "utf8"),
        data: useDeflated ? deflated : plain,
        crc: crc32(plain),
        size: plain.length,
        method: useDeflated ? 8 : 0,
      };
    }
  };
  await Promise.all(Array.from({ length: PARALLEL_DEFLATES }, work));

  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const parts: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;
  for (const entry of packed) {
    // The fields shared by both headers, from "version needed" to the name length.
    const common = Buffer.alloc(26);
    common.writeUInt16LE(entry.method === 8 ? 20 : 10, 0);
    common.writeUInt16LE(entry.name.some((byte) => byte > 0x7f) ? UTF8_NAMES : 0, 2);
    common.writeUInt16LE(entry.method, 4);
    common.writeUInt16LE(time, 6);
    common.writeUInt16LE(day, 8);
    common.writeUInt32LE(entry.crc, 10);
    common.writeUInt32LE(entry.data.length, 14);
    common.writeUInt32LE(entry.size, 18);
    common.writeUInt16LE(entry.name.length, 22);
    const local = Buffer.alloc(4);
    local.writeUInt32LE(LOCAL_HEADER, 0);
    parts.push(local, common, entry.name, entry.data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(CENTRAL_HEADER, 0);
    central.writeUInt16LE(20, 4);
    common.copy(central, 6);
    central.writeUInt32LE(offset, 42);
    directory.push(central, entry.name);
    offset += 30 + entry.name.length + entry.data.length;
  }
  const directorySize = directory.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(END_OF_DIRECTORY, 0);
  end.writeUInt16LE(packed.length, 8);
  end.writeUInt16LE(packed.length, 10);
  end.writeUInt32LE(directorySize, 12);
  end.writeUInt32LE(offset, 16);
  if (packed.length >= 0xffff || offset >= 0xffffffff) throw new Error("The book is too large for a ZIP archive.");
  return Buffer.concat([...parts, ...directory, end]);
}
