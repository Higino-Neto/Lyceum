import { webLocationKey } from "../../../core/reader/webLinks";
import type { FileType, PdfRenderer, TabLocation } from "../../../types/DocumentTab";

export interface BookLocationOptions {
  filePath?: string;
  libraryDocumentId?: string;
  pdfRenderer?: PdfRenderer;
  source?: "library" | "local";
}

export function bookLocation(
  fileHash: string,
  fileName: string,
  fileType: FileType,
  options: BookLocationOptions = {},
): TabLocation {
  return {
    kind: "book",
    fileHash,
    fileName,
    fileType,
    filePath: options.filePath,
    libraryDocumentId: options.libraryDocumentId,
    pdfRenderer: fileType === "pdf" ? options.pdfRenderer ?? "pdfjs" : undefined,
    source: options.source ?? "local",
  };
}

export function webLocation(url: string, title?: string): TabLocation {
  return {
    kind: "web",
    fileHash: webLocationKey(url),
    fileName: title || url,
    fileType: "pdf",
    source: "local",
    url,
  };
}

/** The Caderno: a single tab with the reader's notes. */
export const NOTES_LOCATION: TabLocation = {
  kind: "notes",
  fileHash: "",
  fileName: "",
  fileType: "pdf",
  source: "local",
};

export const NEW_TAB_LOCATION: TabLocation = {
  kind: "newtab",
  fileHash: "",
  fileName: "",
  fileType: "pdf",
  source: "local",
};
