/** Image sniffing and byte helpers that work in Node and in the browser. */

export interface MediaType {
  mediaType: string;
  extension: string;
  /** False for formats browsers and e-readers cannot display (EMF, WMF, TIFF). */
  displayable: boolean;
}

export function sniffImage(data: Uint8Array): MediaType | null {
  const at = (index: number) => data[index] ?? -1;
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return { mediaType: "image/jpeg", extension: "jpg", displayable: true };
  if (at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47) return { mediaType: "image/png", extension: "png", displayable: true };
  if (at(0) === 0x47 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x38) return { mediaType: "image/gif", extension: "gif", displayable: true };
  if (at(0) === 0x52 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x46 && at(8) === 0x57 && at(9) === 0x45 && at(10) === 0x42 && at(11) === 0x50) {
    return { mediaType: "image/webp", extension: "webp", displayable: true };
  }
  if (at(0) === 0x42 && at(1) === 0x4d) return { mediaType: "image/bmp", extension: "bmp", displayable: true };
  // EMF: EMR_HEADER (type 1) with " EMF" signature at offset 40.
  if (at(0) === 0x01 && at(1) === 0x00 && at(2) === 0x00 && at(3) === 0x00 && at(40) === 0x20 && at(41) === 0x45 && at(42) === 0x4d && at(43) === 0x46) {
    return { mediaType: "image/emf", extension: "emf", displayable: false };
  }
  // WMF: placeable (0x9AC6CDD7) or standard header.
  if ((at(0) === 0xd7 && at(1) === 0xcd && at(2) === 0xc6 && at(3) === 0x9a) || (at(0) === 0x01 && at(1) === 0x00 && at(2) === 0x09 && at(3) === 0x00)) {
    return { mediaType: "image/wmf", extension: "wmf", displayable: false };
  }
  if ((at(0) === 0x49 && at(1) === 0x49 && at(2) === 0x2a && at(3) === 0x00) || (at(0) === 0x4d && at(1) === 0x4d && at(2) === 0x00 && at(3) === 0x2a)) {
    return { mediaType: "image/tiff", extension: "tif", displayable: false };
  }
  const head = new TextDecoder().decode(data.subarray(0, 512)).trimStart();
  if (head.startsWith("<svg") || (head.startsWith("<?xml") && head.includes("<svg"))) return { mediaType: "image/svg+xml", extension: "svg", displayable: true };
  return null;
}

export function toBase64(data: Uint8Array): string {
  const globalBuffer = (globalThis as { Buffer?: { from(input: Uint8Array): { toString(encoding: string): string } } }).Buffer;
  if (globalBuffer) return globalBuffer.from(data).toString("base64");
  let binary = "";
  const chunk = 0x8000;
  for (let offset = 0; offset < data.length; offset += chunk) {
    binary += String.fromCharCode(...data.subarray(offset, offset + chunk));
  }
  return btoa(binary);
}

export function dataUri(mediaType: string, data: Uint8Array): string {
  return `data:${mediaType};base64,${toBase64(data)}`;
}

export function utf8(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

// ----- minimal PNG encoder ---------------------------------------------------------

let crcTable: Uint32Array | null = null;

function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let index = start; index < end; index += 1) crc = crcTable[(crc ^ bytes[index]!) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let index = 0; index < bytes.length; index += 1) {
    a = (a + bytes[index]!) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

/**
 * zlib stream with stored (uncompressed) deflate blocks. Images converted
 * from EMF/TIFF are re-compressed by the exporters' image pipeline anyway;
 * what matters here is a valid PNG with no dependency.
 */
function zlibStored(data: Uint8Array): Uint8Array {
  const blockSize = 65535;
  const blocks = Math.max(1, Math.ceil(data.length / blockSize));
  const out = new Uint8Array(2 + data.length + blocks * 5 + 4);
  let offset = 0;
  out[offset++] = 0x78;
  out[offset++] = 0x01;
  for (let block = 0; block < blocks; block += 1) {
    const start = block * blockSize;
    const end = Math.min(data.length, start + blockSize);
    const length = end - start;
    out[offset++] = block === blocks - 1 ? 1 : 0;
    out[offset++] = length & 0xff;
    out[offset++] = (length >>> 8) & 0xff;
    out[offset++] = ~length & 0xff;
    out[offset++] = (~length >>> 8) & 0xff;
    out.set(data.subarray(start, end), offset);
    offset += length;
  }
  const checksum = adler32(data);
  out[offset++] = (checksum >>> 24) & 0xff;
  out[offset++] = (checksum >>> 16) & 0xff;
  out[offset++] = (checksum >>> 8) & 0xff;
  out[offset++] = checksum & 0xff;
  return out.subarray(0, offset);
}

/** Encodes RGBA pixels (row-major, 4 bytes per pixel) as a PNG. */
export function encodePng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const raw = new Uint8Array((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (width * 4 + 1)] = 0;
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  }
  const idat = zlibStored(raw);
  const chunks: Array<[string, Uint8Array]> = [];
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  chunks.push(["IHDR", header], ["IDAT", idat], ["IEND", new Uint8Array(0)]);
  const total = 8 + chunks.reduce((sum, [, data]) => sum + 12 + data.length, 0);
  const png = new Uint8Array(total);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  let offset = 8;
  for (const [type, data] of chunks) {
    const chunkView = new DataView(png.buffer, offset);
    chunkView.setUint32(0, data.length);
    for (let index = 0; index < 4; index += 1) png[offset + 4 + index] = type.charCodeAt(index);
    png.set(data, offset + 8);
    const crc = crc32(png, offset + 4, offset + 8 + data.length);
    new DataView(png.buffer, offset + 8 + data.length).setUint32(0, crc);
    offset += 12 + data.length;
  }
  return png;
}
