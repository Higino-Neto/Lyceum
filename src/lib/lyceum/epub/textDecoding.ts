/** Encoding detection for text files and EPUB parts (no Node or DOM APIs). */
function detectBomEncoding(bytes: Uint8Array): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return "utf-8";
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return "utf-16le";
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return "utf-16be";
  }
  return null;
}

function detectDeclaredEncoding(bytes: Uint8Array): string | null {
  const asciiPrefix = Array.from(bytes.slice(0, 256))
    .map((byte) => (byte >= 0x20 && byte <= 0x7e ? String.fromCharCode(byte) : " "))
    .join("");
  return asciiPrefix.match(/<\?xml[^>]*\bencoding\s*=\s*["']([^"']+)["']/i)?.[1] || null;
}

function detectUtf16WithoutBom(bytes: Uint8Array): string | null {
  const sample = bytes.slice(0, Math.min(bytes.length, 512));
  if (sample.length < 8) return null;
  let evenNulls = 0;
  let oddNulls = 0;
  for (let index = 0; index < sample.length; index += 1) {
    if (sample[index] !== 0) continue;
    if (index % 2 === 0) evenNulls += 1;
    else oddNulls += 1;
  }
  const pairs = Math.floor(sample.length / 2);
  if (oddNulls / pairs > 0.3 && evenNulls / pairs < 0.05) return "utf-16le";
  if (evenNulls / pairs > 0.3 && oddNulls / pairs < 0.05) return "utf-16be";
  return null;
}

const LEGACY_CANDIDATES = ["windows-1252", "shift_jis", "euc-jp", "gb18030", "big5", "euc-kr"] as const;

/**
 * Plausibility of a decoding: replacement characters, C1 controls, private-use
 * and half-width katakana (the usual signs of a wrong code page) count
 * against it; for the CJK encodings, characters outside the scripts they
 * exist to encode count against it too.
 */
function decodingPenalty(decoded: string, encoding: string) {
  let bad = 0;
  let cjk = 0;
  let latinHigh = 0;
  let kana = 0;
  let hangul = 0;
  for (const char of decoded) {
    const code = char.codePointAt(0)!;
    if (code >= 0x3040 && code <= 0x30ff) kana += 1;
    else if (code >= 0xac00 && code <= 0xd7af) hangul += 1;
    if (code === 0xfffd || (code >= 0x80 && code <= 0x9f) || (code >= 0xe000 && code <= 0xf8ff)) bad += 3;
    else if (code >= 0xff61 && code <= 0xff9f) bad += 1;
    else if ((code >= 0x3040 && code <= 0x30ff) || (code >= 0x4e00 && code <= 0x9fff) || (code >= 0xac00 && code <= 0xd7af) || (code >= 0x3000 && code <= 0x303f) || (code >= 0xff01 && code <= 0xff5e)) cjk += 1;
    else if (code >= 0xa0 && code <= 0x24f) latinHigh += 1;
    else if (code > 0x24f && code < 0x3000 && !(code >= 0x2000 && code <= 0x206f) && !(code >= 0x370 && code <= 0x52f)) bad += 1;
  }
  if (encoding !== "windows-1252") {
    // Multibyte decodings of Latin text produce scattered rare ideographs; a
    // real CJK text is dominated by them, with kana for Japanese.
    if (cjk === 0) bad += decoded.length;
    bad += latinHigh * 2;
  }
  let penalty = bad / Math.max(1, decoded.length);
  // Japanese is written with kana and Korean with hangul; a Chinese code page
  // reading Japanese bytes yields valid but kana-less ideographs.
  if (encoding === "shift_jis" || encoding === "euc-jp") penalty -= Math.min(0.3, kana / Math.max(1, decoded.length));
  if (encoding === "euc-kr") penalty -= Math.min(0.3, hangul / Math.max(1, decoded.length));
  if (encoding === "windows-1252") {
    // Latin text has a few accented letters; multibyte text read as a single
    // byte code page is mostly high characters.
    let high = 0;
    for (const char of decoded) if (char.charCodeAt(0) >= 0x80) high += 1;
    penalty += Math.max(0, high / Math.max(1, decoded.length) - 0.15) * 2;
  }
  return penalty;
}

function isValidUtf8(data: Uint8Array) {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(data);
    return true;
  } catch {
    return false;
  }
}

/** Best legacy code page for bytes that are not UTF-8. */
export function detectLegacyEncoding(data: Uint8Array): string {
  const sample = data.subarray(0, Math.min(data.length, 256 * 1024));
  let best: { encoding: string; penalty: number } = { encoding: "windows-1252", penalty: Number.POSITIVE_INFINITY };
  for (const encoding of LEGACY_CANDIDATES) {
    let decoded: string;
    try {
      decoded = new TextDecoder(encoding, { fatal: false }).decode(sample);
    } catch {
      continue;
    }
    const penalty = decodingPenalty(decoded, encoding);
    if (penalty < best.penalty - 1e-9) best = { encoding, penalty };
  }
  return best.encoding;
}

export function decodeTextBytes(bytes: Uint8Array | ArrayBuffer, fallback = "utf-8") {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let encoding = detectBomEncoding(data) || detectDeclaredEncoding(data) || detectUtf16WithoutBom(data) || fallback;
  if (encoding.toLowerCase() === "utf-8" && !detectBomEncoding(data) && !isValidUtf8(data)) {
    // A truncated sequence at the very end is still UTF-8.
    const head = data.subarray(0, Math.max(0, data.length - 4));
    if (!isValidUtf8(head) || data.length < 8) {
      const decoded = new TextDecoder("utf-8", { fatal: false }).decode(data);
      if ((decoded.match(/\ufffd/g)?.length || 0) > Math.max(2, decoded.length * 0.001)) encoding = detectLegacyEncoding(data);
    }
  }

  try {
    return new TextDecoder(encoding, { fatal: false }).decode(data).replace(/^\ufeff/, "");
  } catch {
    return new TextDecoder(fallback, { fatal: false }).decode(data).replace(/^\ufeff/, "");
  }
}
