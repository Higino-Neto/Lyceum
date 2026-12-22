/** Custom URL schemes: covers, PDF.js assets and streamed book bytes for the renderer. */
import { getCachedPdfBuffer } from "../services/pdfCache";
import { getPdfSource } from "../services/pdfSourceRegistry";
import { EPUB_STREAM_SCHEME, handleEpubStreamRequest, setEpubSourceResolver } from "../services/epubStreamSource";
import { pageFileForUrl } from "../services/page-reader";
import { parseByteRange } from "../services/pdfByteRange";
import path from "node:path";
import { getDocumentByHash } from "../local-database";
import { resolvePdfjsAssetPath } from "./pdfjs-asset-path";
import fs from "fs";
import electron from "electron";
import { devServerUrl } from "./runtime-paths";
import { findThumbnailByHash } from "../services/thumbnails";
import { findFileByHash } from "../services/library-files";
import { LIBRARY_PATH, SHA256_HEX_PATTERN, THUMBNAILS_DIR, USER_DATA_PATH } from "../services/file-service";

const { protocol } = electron;

const PDFJS_ASSET_MIME_TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".bcmap": "application/octet-stream",
  ".ftl": "text/plain; charset=utf-8",
  ".pfb": "application/octet-stream",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

function getPdfjsAssetsRoot(): string {
  return path.join(process.env.VITE_PUBLIC!, "pdfjs");
}

function getPdfjsAssetPath(requestUrl: string): string | null {
  // The Electron protocol bypasses Vite. In dev, serve the Lyceum overlay
  // from source so the iframe sees the same edits as the HMR watcher.
  return resolvePdfjsAssetPath(
    requestUrl,
    getPdfjsAssetsRoot(),
    devServerUrl() ? path.join(process.env.APP_ROOT!, "resources", "pdfjs-viewer") : undefined,
  );
}

async function createLocalFileResponse(
  filePath: string,
  contentType?: string,
  request?: Electron.ProtocolRequest,
): Promise<Electron.ProtocolResponse> {
  const headers: Record<string, string> = {};
  if (contentType) {
    headers["Content-Type"] = contentType;
  }
  headers["Access-Control-Allow-Origin"] = "*";
  headers["Cross-Origin-Resource-Policy"] = "cross-origin";
  headers["Accept-Ranges"] = "bytes";

  const stat = await fs.promises.stat(filePath);
  const fileSize = stat.size;
  headers["Content-Length"] = String(fileSize);

  const rangeHeader = Object.entries(request?.headers ?? {}).find(
    ([name]) => name.toLowerCase() === "range",
  )?.[1] ?? null;
  const range = parseByteRange(rangeHeader, fileSize);
  if (range && "unsatisfiable" in range) {
    return {
      statusCode: 416,
      headers: { "Content-Range": `bytes */${fileSize}` },
    };
  }
  if (range && "start" in range) {
    const { start, end } = range;

    const length = end - start + 1;
    headers["Content-Range"] = `bytes ${start}-${end}/${fileSize}`;
    headers["Content-Length"] = String(length);
    return { data: fs.createReadStream(filePath, { start, end }), statusCode: 206, headers };
  }

  return { data: fs.createReadStream(filePath), statusCode: 200, headers };
}

async function handlePdfjsAssetRequest(request: Electron.ProtocolRequest): Promise<Electron.ProtocolResponse> {
  const assetPath = getPdfjsAssetPath(request.url);
  if (!assetPath || !fs.existsSync(assetPath) || !fs.statSync(assetPath).isFile()) {
    return { statusCode: 404 };
  }

  const contentType =
    PDFJS_ASSET_MIME_TYPES[path.extname(assetPath).toLowerCase()] ||
    "application/octet-stream";

  const response = await createLocalFileResponse(assetPath, contentType, request);
  if (devServerUrl()) {
    response.headers = { ...response.headers, "Cache-Control": "no-store" };
  }
  return response;
}

const lyceumPdfDiagnosed = new Set<string>();

function parseLyceumPdfHash(requestUrl: string): string | null {
  try {
    const url = new URL(requestUrl);
    const candidate = path.basename(url.pathname, ".pdf") || url.hostname.replace(/\.pdf$/i, "");
    return SHA256_HEX_PATTERN.test(candidate) ? candidate : null;
  } catch {
    return null;
  }
}

async function handleLyceumPdfRequest(request: Electron.ProtocolRequest): Promise<Electron.ProtocolResponse> {
  const pages = pageFileForUrl(request.url);
  if (pages) return createLocalFileResponse(pages, "application/pdf", request);

  const fileHash = parseLyceumPdfHash(request.url);
  if (!fileHash) {
    return { statusCode: 404 };
  }

  if (!lyceumPdfDiagnosed.has(fileHash)) {
    const openedPath = getPdfSource(fileHash);
    const sourcePreview = openedPath && fs.existsSync(openedPath)
      ? `path=${openedPath}`
      : `buffer=${getCachedPdfBuffer(fileHash)?.length ?? "none"}`;
    try {
      const size = openedPath && fs.existsSync(openedPath)
        ? (await fs.promises.stat(openedPath)).size
        : getCachedPdfBuffer(fileHash)?.length ?? 0;
      console.warn(`[lyceum-pdf] serving ${fileHash} -> ${sourcePreview} size=${size}`);
    } catch {
      console.warn(`[lyceum-pdf] serving ${fileHash} -> ${sourcePreview} size=unknown`);
    }
    lyceumPdfDiagnosed.add(fileHash);
  }

  const openedPath = getPdfSource(fileHash);
  if (openedPath && fs.existsSync(openedPath)) {
    return createLocalFileResponse(openedPath, "application/pdf", request);
  }

  // Fall back to an in-memory buffer when no source file is available.
  // This mirrors how the previous renderer loaded the PDF directly from memory
  // and guarantees the bytes are served even when the database hash is stale or
  // the file is no longer resolvable by path on disk.
  const cachedBuffer = getCachedPdfBuffer(fileHash);
  if (cachedBuffer) {
    return createLocalFileResponseFromBuffer(cachedBuffer, request);
  }

  const document = getDocumentByHash(fileHash);
  if (document?.filePath && document.fileType === "pdf" && fs.existsSync(document.filePath)) {
    return createLocalFileResponse(document.filePath, "application/pdf", request);
  }

  // The database hash may be stale (e.g. the file was rewritten after a
  // metadata/cover edit, conversion, or a moved file). Fall back to locating
  // the file by its content hash on disk, mirroring reopenDocument's logic.
  const foundPath = await findFileByHash(fileHash, [LIBRARY_PATH(), USER_DATA_PATH()]);
  if (foundPath) {
    return createLocalFileResponse(foundPath, "application/pdf", request);
  }

  return { statusCode: 404 };
}

function createLocalFileResponseFromBuffer(
  buffer: Buffer,
  request?: Electron.ProtocolRequest,
): Electron.ProtocolResponse {
  const headers: Record<string, string> = {
    "Content-Type": "application/pdf",
    "Access-Control-Allow-Origin": "*",
    "Cross-Origin-Resource-Policy": "cross-origin",
    "Accept-Ranges": "bytes",
  };

  const fileSize = buffer.length;
  headers["Content-Length"] = String(fileSize);

  const rangeHeader = Object.entries(request?.headers ?? {}).find(
    ([name]) => name.toLowerCase() === "range",
  )?.[1] ?? null;
  const range = parseByteRange(rangeHeader, fileSize);
  if (range && "unsatisfiable" in range) {
    return {
      statusCode: 416,
      headers: { "Content-Range": `bytes */${fileSize}` },
    };
  }
  if (range && "start" in range) {
    const { start, end } = range;

    const slice = buffer.subarray(start, end + 1);
    headers["Content-Range"] = `bytes ${start}-${end}/${fileSize}`;
    headers["Content-Length"] = String(slice.length);
    return { data: slice, statusCode: 206, headers };
  }

  return { data: buffer, statusCode: 200, headers };
}

/** Must run before app ready: lets the renderer fetch/stream these schemes. */
export function registerPrivilegedSchemes() {
  protocol.registerSchemesAsPrivileged([
    { scheme: "thumb", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
    { scheme: "img-preview", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
    { scheme: "lyceum-pdfjs", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
    { scheme: "lyceum-pdf", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
    { scheme: "pdf-resource", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
    { scheme: EPUB_STREAM_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
  ]);
}

function parseThumbUrlHash(requestUrl: string): string {
  const url = new URL(requestUrl);
  return (url.hostname || url.pathname.replace(/^\/+/, "")).replace(/\/+$/, "");
}

function registerStreamProtocol(
  scheme: string,
  handler: (request: Electron.ProtocolRequest) => Electron.ProtocolResponse | Promise<Electron.ProtocolResponse>,
) {
  const registered = protocol.registerStreamProtocol(scheme, (request, callback) => {
    void Promise.resolve(handler(request))
      .then(callback)
      .catch((error) => {
        console.error(`[Protocol] ${scheme}: request failed`, error);
        callback({ statusCode: 500 });
      });
  });
  if (!registered) {
    throw new Error(`Could not register ${scheme}: protocol handler`);
  }
}

/** Serves covers, PDF.js assets and book bytes to the renderer (after app ready). */
export function registerAppProtocols() {
  registerStreamProtocol("thumb", (request) => {
    const fileHash = parseThumbUrlHash(request.url);
    if (!SHA256_HEX_PATTERN.test(fileHash)) {
      return { statusCode: 404 };
    }
    const thumbPath = findThumbnailByHash(THUMBNAILS_DIR(), fileHash);
    if (!thumbPath) {
      return { statusCode: 404 };
    }
    return createLocalFileResponse(thumbPath);
  });

  registerStreamProtocol("img-preview", async (request) => {
    try {
      const filePath = decodeURIComponent(request.url.replace(/^img-preview:/, ""));
      const ext = path.extname(filePath).toLowerCase();
      const mimeType = ext === ".png" ? "image/png" : ext === ".gif" ? "image/gif" : "image/jpeg";
      return await createLocalFileResponse(filePath, mimeType, request);
    } catch {
      return { statusCode: 404 };
    }
  });

  registerStreamProtocol("lyceum-pdfjs", (request) => {
    return handlePdfjsAssetRequest(request);
  });

  registerStreamProtocol("lyceum-pdf", (request) => {
    return handleLyceumPdfRequest(request);
  });

  registerStreamProtocol(EPUB_STREAM_SCHEME, (request) => handleEpubStreamRequest(request));
  setEpubSourceResolver((fileHash) => getDocumentByHash(fileHash)?.filePath ?? undefined);

  registerStreamProtocol("pdf-resource", async (request) => {
    const filePath = request.url.replace(/^pdf-resource:\/\//, "");
    return createLocalFileResponse(decodeURIComponent(filePath), "application/pdf", request);
  });
}
