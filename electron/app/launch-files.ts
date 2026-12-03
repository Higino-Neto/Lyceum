/** Books handed over by the OS: "Open with Lyceum", `lyceum <file>`, a second launch. */
import { fileURLToPath } from "node:url";
import { isReaderSupportedPath } from "../services/reader-format-service";
import { sendToMainWindow } from "./main-window";
import fs from "fs";
import { openReadableFile } from "../services/library-files";

/**
 * Linux desktop entries launch with `%U`, so file managers may hand over
 * `file://` URIs instead of plain paths. Normalize both forms.
 */
export function findLaunchFileArg(args: string[]): string | undefined {
  for (const arg of args) {
    if (!arg || arg.startsWith("-")) continue;
    let candidate = arg;
    if (/^file:\/\//i.test(arg)) {
      try {
        candidate = fileURLToPath(arg);
      } catch {
        continue;
      }
    }
    if (isReaderSupportedPath(candidate)) return candidate;
  }
  return undefined;
}

type OpenedReadableDocument = NonNullable<Awaited<ReturnType<typeof openReadableFile>>>;

/**
 * Opens a file handed over by the OS (file manager, `lyceum <file>`). The
 * reader streams PDFs (lyceum-pdf://) and EPUBs (lyceum-epub://), so the
 * book's bytes are never loaded here or copied to the renderer.
 */
export async function openLaunchFile(filePath: string): Promise<OpenedReadableDocument | null> {
  if (!fs.existsSync(filePath)) {
    console.error("[Main] Launch file not found:", filePath);
    return null;
  }
  if (!isReaderSupportedPath(filePath)) {
    console.error("[Main] Invalid launch file type:", filePath);
    return null;
  }
  try {
    const document = await openReadableFile(filePath, { readBuffer: false });
    if (!document) console.log("[Main] Failed to open document:", filePath);
    return document;
  } catch (error) {
    console.error("[Main] Error opening launch file:", error);
    return null;
  }
}

export function sendOpenedDocument(document: OpenedReadableDocument) {
  sendToMainWindow("file-opened", document.fileType === "pdf"
    ? { ...document, fileBuffer: undefined }
    : document);
}
