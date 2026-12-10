/**
 * Cleaning for PDF document-information strings (Title, Author...), shared
 * by the desktop importer and the mobile app.
 *
 * Raw values can arrive still in PDF syntax: literal strings with escapes
 * ("(Impress\343o)", octal \343 = "ã" in PDFDocEncoding), hex strings
 * ("<FEFF0041>"), or UTF-16BE with a byte-order mark. Authors are often junk
 * filled in by the authoring tool ("Administrador", "user") and titles are
 * often just the file name ("pdfcoffee.com statistical-decisions.docx").
 */

function decodeBytes(bytes: number[]): string {
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let text = "";
    for (let index = 2; index + 1 < bytes.length; index += 2) text += String.fromCharCode(((bytes[index] ?? 0) << 8) | (bytes[index + 1] ?? 0));
    return text;
  }
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(bytes.slice(3)));
    } catch {
      /* fall through to single-byte decoding */
    }
  }
  // PDFDocEncoding matches Latin-1 for the printable range used in titles.
  return String.fromCharCode(...bytes);
}

function decodeLiteral(body: string): string {
  const bytes: number[] = [];
  for (let index = 0; index < body.length; index += 1) {
    const char = body.charAt(index);
    if (char !== "\\") {
      const code = char.charCodeAt(0);
      if (code > 0xff) return body; // already decoded text, not PDF syntax
      bytes.push(code);
      continue;
    }
    const next = body[index + 1];
    if (next === undefined) break;
    const simple: Record<string, number> = { n: 10, r: 13, t: 9, b: 8, f: 12, "(": 40, ")": 41, "\\": 92 };
    const mapped = simple[next];
    if (mapped !== undefined) {
      bytes.push(mapped);
      index += 1;
    } else if (/[0-7]/.test(next)) {
      const octal = body.slice(index + 1, index + 4).match(/^[0-7]{1,3}/)![0];
      bytes.push(parseInt(octal, 8) & 0xff);
      index += octal.length;
    } else if (next === "\n" || next === "\r") {
      index += next === "\r" && body[index + 2] === "\n" ? 2 : 1;
    } else {
      bytes.push(next.charCodeAt(0));
      index += 1;
    }
  }
  return decodeBytes(bytes);
}

/** Decodes a PDF info string that may still be in PDF syntax. */
export function decodePdfInfoString(raw: unknown): string {
  if (typeof raw !== "string") return "";
  let value = raw.trim();
  const hex = value.match(/^<([0-9a-fA-F\s]*)>$/);
  if (hex) {
    const digits = (hex[1] ?? "").replace(/\s+/g, "");
    const padded = digits.length % 2 ? `${digits}0` : digits;
    const bytes: number[] = [];
    for (let index = 0; index < padded.length; index += 2) bytes.push(parseInt(padded.slice(index, index + 2), 16));
    value = decodeBytes(bytes);
  } else if (value.startsWith("(") && value.endsWith(")")) {
    value = decodeLiteral(value.slice(1, -1));
  } else if (/\\[0-7]{3}/.test(value)) {
    value = decodeLiteral(value);
  } else if (value.length >= 2 && value.charCodeAt(0) === 0xfe && value.charCodeAt(1) === 0xff) {
    value = decodeBytes([...value].map((char) => char.charCodeAt(0) & 0xff));
  }
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u001f\u007f\ufeff]+/g, " ").replace(/\s+/g, " ").trim();
}

const JUNK_AUTHORS = new Set([
  "administrator", "administrador", "administrateur", "admin", "user", "usuario", "usuário", "utilisateur",
  "owner", "proprietario", "proprietário", "author", "autor", "auteur", "unknown", "desconhecido", "anonymous",
  "microsoft", "microsoft office user", "usuario do windows", "usuário do windows", "windows user", "pc", "home", "default",
  "dell", "hp", "lenovo", "acer", "asus", "samsung", "toshiba",
]);

/** Authors the authoring tool filled in instead of a person. */
export function isJunkPdfAuthor(author: string): boolean {
  const normalized = author.trim().toLowerCase().replace(/\s+/g, " ");
  if (!normalized || normalized.length < 2) return true;
  if (JUNK_AUTHORS.has(normalized)) return true;
  if (/^(user|usuario|usuário|admin|pc|desktop|laptop)[-_\s]?\d*$/.test(normalized)) return true;
  if (/^(desktop|laptop|win)-[a-z0-9]{5,}$/.test(normalized)) return true;
  return /^(microsoft|adobe|libreoffice|openoffice|pdf|writer|acrobat)\b/.test(normalized) && !/\s[a-z]+\s[a-z]+/.test(normalized.replace(/^(microsoft|adobe)\s/, ""));
}

const JUNK_TITLES = /^(untitled|sem t[ií]tulo|documento?\s*\d*|document\s*\d*|microsoft word\s*-.*|slide\s*\d+|apresenta[cç][aã]o\s*\d*|presentation\d*|title|t[ií]tulo)$/i;

/** Titles that are really a file name, a generator default or a URL. */
export function isUnhelpfulPdfTitle(title: string, fileName?: string): boolean {
  const value = title.trim();
  if (value.length < 2) return true;
  if (JUNK_TITLES.test(value)) return true;
  if (/\.(pdf|docx?|odt|rtf|txt|pptx?|indd|tex|dvi|ps|qxd|p65|epub|html?)\s*$/i.test(value)) return true;
  if (/^(https?:\/\/|www\.)/i.test(value) || /\b[a-z0-9-]+\.(com|net|org|br|info)\b/i.test(value) && value.split(/\s+/).length <= 4) return true;
  if (/^[\w-]+$/.test(value) && /[_-]/.test(value) && !/\s/.test(value)) return true;
  if (/^[\d\s._-]+$/.test(value)) return true;
  if (fileName) {
    const base = fileName.replace(/\.[^.]+$/, "").toLowerCase();
    if (value.toLowerCase() === base && /[_-]/.test(base)) return true;
  }
  return false;
}

/** Turns a file name into a readable title ("Crime_and-Punishment.pdf" -> "Crime and Punishment"). */
export function titleFromFileName(fileName: string): string {
  return fileName
    .replace(/\.[^.]+$/, "")
    .replace(/\s*\((z-library|z-lib|1lib)[^)]*\)\s*/gi, " ")
    .replace(/^pdfcoffee\.com[_\s-]*/i, "")
    .replace(/[_]+/g, " ")
    .replace(/(?<=\S)-(?=\S)/g, (match, offset, whole) => (/\d/.test(whole[offset - 1] ?? "") && /\d/.test(whole[offset + 1] ?? "") ? match : " "))
    .replace(/\s+/g, " ")
    .trim();
}

/** Clean title/author for a PDF given its raw info dictionary values. */
export function cleanPdfMetadata(raw: { title?: unknown; author?: unknown }, fileName: string): { title: string; author?: string } {
  const title = decodePdfInfoString(raw.title);
  const author = decodePdfInfoString(raw.author);
  return {
    title: title && !isUnhelpfulPdfTitle(title, fileName) ? title : titleFromFileName(fileName) || title || fileName,
    author: author && !isJunkPdfAuthor(author) ? author : undefined,
  };
}
