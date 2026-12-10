/**
 * Font obfuscation in EPUB (META-INF/encryption.xml).
 *
 * Two schemes are common, both a XOR over the start of the file:
 * - IDPF (http://www.idpf.org/2008/embedding): the key is the SHA-1 of the
 *   package's unique identifier with whitespace removed; the first 1040
 *   bytes are XORed with it, cyclically.
 * - Adobe (http://ns.adobe.com/pdf/enc#RC): the key is the 16 bytes of the
 *   identifier's UUID; the first 1024 bytes are XORed with it.
 *
 * Fonts are stored de-obfuscated in the package, so every exporter sees a
 * plain font; the EPUB exporter writes them unobfuscated.
 */
import { createHash } from "node:crypto";

export const IDPF_OBFUSCATION = "http://www.idpf.org/2008/embedding";
export const ADOBE_OBFUSCATION = "http://ns.adobe.com/pdf/enc#RC";

/** Archive path (as written in the file, case kept) -> algorithm URI. */
export function parseEncryptionXml(xml: string): Map<string, string> {
  const entries = new Map<string, string>();
  const blocks = xml.match(/<(?:\w+:)?EncryptedData\b[\s\S]*?<\/(?:\w+:)?EncryptedData>/g) ?? [];
  for (const block of blocks) {
    const algorithm = /<(?:\w+:)?EncryptionMethod\b[^>]*\bAlgorithm\s*=\s*["']([^"']+)["']/.exec(block)?.[1];
    const uri = /<(?:\w+:)?CipherReference\b[^>]*\bURI\s*=\s*["']([^"']+)["']/.exec(block)?.[1];
    if (!algorithm || !uri) continue;
    let path = uri.replace(/&amp;/g, "&");
    try {
      path = decodeURIComponent(path);
    } catch {
      // Keep the literal path.
    }
    entries.set(path.replace(/^\/+/, ""), algorithm);
  }
  return entries;
}

function xorPrefix(data: Uint8Array, key: Uint8Array, length: number) {
  const output = new Uint8Array(data);
  const end = Math.min(length, output.length);
  for (let index = 0; index < end; index += 1) output[index] = output[index]! ^ key[index % key.length]!;
  return output;
}

function idpfKey(identifier: string) {
  return new Uint8Array(createHash("sha1").update(identifier.replace(/[\u0020\u0009\u000d\u000a]/g, ""), "utf8").digest());
}

function adobeKey(identifier: string): Uint8Array | null {
  const hex = identifier.replace(/^urn:uuid:/i, "").replace(/[^0-9a-f]/gi, "");
  if (hex.length !== 32) return null;
  return Uint8Array.from(hex.match(/../g)!.map((pair) => Number.parseInt(pair, 16)));
}

/** True for the signatures of TrueType, OpenType and WOFF fonts. */
export function looksLikeFont(data: Uint8Array) {
  if (data.length < 4) return false;
  const tag = String.fromCharCode(data[0]!, data[1]!, data[2]!, data[3]!);
  return (data[0] === 0 && data[1] === 1 && data[2] === 0 && data[3] === 0)
    || tag === "OTTO" || tag === "true" || tag === "typ1" || tag === "wOFF" || tag === "wOF2" || tag === "ttcf";
}

export function obfuscateIdpf(data: Uint8Array, identifier: string) {
  return xorPrefix(data, idpfKey(identifier), 1040);
}

/**
 * Reverses the obfuscation. Tries every identifier of the package (books in
 * the wild often key the font to an identifier other than the unique one)
 * and keeps the first result that is a font.
 */
export function deobfuscateFont(data: Uint8Array, algorithm: string, identifiers: string[]): Uint8Array | null {
  if (looksLikeFont(data)) return data;
  for (const identifier of identifiers) {
    let candidate: Uint8Array | null = null;
    if (algorithm === IDPF_OBFUSCATION) candidate = xorPrefix(data, idpfKey(identifier), 1040);
    else if (algorithm === ADOBE_OBFUSCATION) {
      const key = adobeKey(identifier);
      if (key) candidate = xorPrefix(data, key, 1024);
    }
    if (candidate && looksLikeFont(candidate)) return candidate;
  }
  return null;
}
