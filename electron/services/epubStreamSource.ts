import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { ZipEntryReader } from "./zip-entry-reader";

/**
 * Serves EPUB entries to the reader over `lyceum-epub://<fileHash>/<entry>`.
 * epub.js then opens the book as a directory and fetches only the chapters,
 * styles and images it shows, instead of receiving (and copying, unzipping
 * and blob-converting) the whole file in the renderer.
 */
export const EPUB_STREAM_SCHEME = "lyceum-epub";

const MAX_SOURCES = 100;
const MAX_OPEN_READERS = 4;
const sources = new Map<string, string>();
const readers = new Map<string, { mtimeMs: number; reader: Promise<ZipEntryReader> }>();
let fallbackResolver: ((fileHash: string) => string | undefined) | null = null;

const MIME_TYPES: Record<string, string> = {
  ".xhtml": "application/xhtml+xml",
  ".html": "text/html",
  ".htm": "text/html",
  ".xml": "application/xml",
  ".opf": "application/oebps-package+xml",
  ".ncx": "application/x-dtbncx+xml",
  ".css": "text/css",
  ".js": "text/javascript",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
};

/** Remembers which file an opened EPUB (or its converted reader copy) lives in. */
export function registerEpubSource(fileHash: string, filePath: string): void {
  if (!/^[a-f0-9]{64}$/i.test(fileHash) || !filePath) return;
  sources.delete(fileHash);
  sources.set(fileHash, filePath);
  while (sources.size > MAX_SOURCES) {
    const oldest = sources.keys().next().value as string | undefined;
    if (!oldest) break;
    sources.delete(oldest);
  }
}

/** Resolves hashes never opened in this session (e.g. a restored tab), from the library. */
export function setEpubSourceResolver(resolver: (fileHash: string) => string | undefined) {
  fallbackResolver = resolver;
}

function sourceFor(fileHash: string): string | undefined {
  const known = sources.get(fileHash);
  if (known && fs.existsSync(known)) return known;
  const resolved = fallbackResolver?.(fileHash);
  if (resolved && resolved.toLowerCase().endsWith(".epub") && fs.existsSync(resolved)) {
    registerEpubSource(fileHash, resolved);
    return resolved;
  }
  return undefined;
}

async function readerFor(filePath: string): Promise<ZipEntryReader> {
  const { mtimeMs } = await fs.promises.stat(filePath);
  const cached = readers.get(filePath);
  if (cached && cached.mtimeMs === mtimeMs) {
    readers.delete(filePath);
    readers.set(filePath, cached);
    return cached.reader;
  }
  const reader = ZipEntryReader.open(filePath);
  readers.set(filePath, { mtimeMs, reader });
  reader.catch(() => readers.delete(filePath));
  while (readers.size > MAX_OPEN_READERS) {
    const oldest = readers.keys().next().value as string | undefined;
    if (!oldest) break;
    readers.delete(oldest);
  }
  return reader;
}

export function parseEpubStreamUrl(url: string): { fileHash: string; entry: string } | null {
  const match = /^lyceum-epub:\/\/([a-f0-9]{64})\/(.*)$/i.exec(url.split(/[?#]/)[0]);
  if (!match) return null;
  try {
    const entry = decodeURIComponent(match[2]).replace(/^\/+/, "");
    if (!entry || entry.split("/").includes("..")) return null;
    return { fileHash: match[1].toLowerCase(), entry };
  } catch {
    return null;
  }
}

export async function handleEpubStreamRequest(request: { url: string }): Promise<Electron.ProtocolResponse> {
  const parsed = parseEpubStreamUrl(request.url);
  if (!parsed) return { statusCode: 400 };
  const filePath = sourceFor(parsed.fileHash);
  if (!filePath) return { statusCode: 404 };
  const data = await (await readerFor(filePath)).read(parsed.entry);
  if (!data) return { statusCode: 404 };
  const mimeType = MIME_TYPES[path.extname(parsed.entry).toLowerCase()] ?? "application/octet-stream";
  return {
    statusCode: 200,
    headers: {
      "Content-Type": mimeType,
      "Content-Length": String(data.length),
      "Access-Control-Allow-Origin": "*",
      "Cross-Origin-Resource-Policy": "cross-origin",
      "Cache-Control": "no-cache",
    },
    data: Readable.from([data]),
  };
}
