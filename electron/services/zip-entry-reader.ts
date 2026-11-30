import fs from "node:fs";
import zlib from "node:zlib";
import { promisify } from "node:util";

const inflateRaw = promisify(zlib.inflateRaw);

const EOCD_SIGNATURE = 0x06054b50;
const ZIP64_EOCD_LOCATOR_SIGNATURE = 0x07064b50;
const ZIP64_EOCD_SIGNATURE = 0x06064b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const MAX_EOCD_SEARCH = 0xffff + 22;

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

/**
 * Reads single entries of a zip file (EPUB) on demand: only the central
 * directory and the requested entry's bytes are read, never the whole file,
 * and nothing blocks the main thread.
 */
export class ZipEntryReader {
  private constructor(
    private readonly filePath: string,
    private readonly entries: Map<string, ZipEntry>,
  ) {}

  static async open(filePath: string): Promise<ZipEntryReader> {
    const handle = await fs.promises.open(filePath, "r");
    try {
      const { size } = await handle.stat();
      const tailLength = Math.min(size, MAX_EOCD_SEARCH);
      const tail = Buffer.alloc(tailLength);
      await handle.read(tail, 0, tailLength, size - tailLength);

      let eocd = -1;
      for (let index = tailLength - 22; index >= 0; index -= 1) {
        if (tail.readUInt32LE(index) === EOCD_SIGNATURE) {
          eocd = index;
          break;
        }
      }
      if (eocd < 0) throw new Error("Not a zip file (no end of central directory)");

      let entryCount = tail.readUInt16LE(eocd + 10);
      let directorySize = tail.readUInt32LE(eocd + 12);
      let directoryOffset = tail.readUInt32LE(eocd + 16);

      // Zip64: the 32-bit fields are saturated and the real values live in the zip64 record.
      const locator = eocd - 20;
      if (locator >= 0 && tail.readUInt32LE(locator) === ZIP64_EOCD_LOCATOR_SIGNATURE) {
        const zip64Offset = Number(tail.readBigUInt64LE(locator + 8));
        const record = Buffer.alloc(56);
        await handle.read(record, 0, 56, zip64Offset);
        if (record.readUInt32LE(0) === ZIP64_EOCD_SIGNATURE) {
          entryCount = Number(record.readBigUInt64LE(32));
          directorySize = Number(record.readBigUInt64LE(40));
          directoryOffset = Number(record.readBigUInt64LE(48));
        }
      }

      const directory = Buffer.alloc(directorySize);
      await handle.read(directory, 0, directorySize, directoryOffset);
      const entries = new Map<string, ZipEntry>();
      let cursor = 0;
      for (let index = 0; index < entryCount && cursor + 46 <= directory.length; index += 1) {
        if (directory.readUInt32LE(cursor) !== CENTRAL_SIGNATURE) break;
        const flags = directory.readUInt16LE(cursor + 8);
        const method = directory.readUInt16LE(cursor + 10);
        let compressedSize = directory.readUInt32LE(cursor + 20);
        let uncompressedSize = directory.readUInt32LE(cursor + 24);
        const nameLength = directory.readUInt16LE(cursor + 28);
        const extraLength = directory.readUInt16LE(cursor + 30);
        const commentLength = directory.readUInt16LE(cursor + 32);
        let localHeaderOffset = directory.readUInt32LE(cursor + 42);
        const nameBytes = directory.subarray(cursor + 46, cursor + 46 + nameLength);
        // Bit 11: UTF-8 names; older tools wrote CP437, which is ASCII for EPUB paths.
        const name = nameBytes.toString(flags & 0x800 ? "utf8" : "latin1");

        const extra = directory.subarray(cursor + 46 + nameLength, cursor + 46 + nameLength + extraLength);
        for (let offset = 0; offset + 4 <= extra.length;) {
          const id = extra.readUInt16LE(offset);
          const length = extra.readUInt16LE(offset + 2);
          if (id === 0x0001) {
            let field = offset + 4;
            if (uncompressedSize === 0xffffffff) { uncompressedSize = Number(extra.readBigUInt64LE(field)); field += 8; }
            if (compressedSize === 0xffffffff) { compressedSize = Number(extra.readBigUInt64LE(field)); field += 8; }
            if (localHeaderOffset === 0xffffffff) { localHeaderOffset = Number(extra.readBigUInt64LE(field)); }
          }
          offset += 4 + length;
        }

        if (!name.endsWith("/")) {
          entries.set(name, { name, method, compressedSize, uncompressedSize, localHeaderOffset });
        }
        cursor += 46 + nameLength + extraLength + commentLength;
      }
      return new ZipEntryReader(filePath, entries);
    } finally {
      await handle.close();
    }
  }

  has(name: string): boolean {
    return this.find(name) !== undefined;
  }

  /** The entry's uncompressed bytes, or null when it does not exist. */
  async read(name: string): Promise<Buffer | null> {
    const entry = this.find(name);
    if (!entry) return null;
    const handle = await fs.promises.open(this.filePath, "r");
    try {
      const header = Buffer.alloc(30);
      await handle.read(header, 0, 30, entry.localHeaderOffset);
      if (header.readUInt32LE(0) !== LOCAL_SIGNATURE) throw new Error(`Corrupt zip entry ${name}`);
      const dataOffset = entry.localHeaderOffset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
      const compressed = Buffer.alloc(entry.compressedSize);
      await handle.read(compressed, 0, entry.compressedSize, dataOffset);
      if (entry.method === 0) return compressed;
      if (entry.method === 8) return await inflateRaw(compressed) as Buffer;
      throw new Error(`Unsupported zip compression method ${entry.method} for ${name}`);
    } finally {
      await handle.close();
    }
  }

  /** Exact match first; EPUB links sometimes differ only in letter case. */
  private find(name: string): ZipEntry | undefined {
    const exact = this.entries.get(name);
    if (exact) return exact;
    const lower = name.toLowerCase();
    for (const [key, entry] of this.entries) {
      if (key.toLowerCase() === lower) return entry;
    }
    return undefined;
  }
}
