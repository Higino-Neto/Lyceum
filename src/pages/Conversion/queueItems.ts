/** What is known of a book in the conversion queue. */
import type { ConversionOutputFormat, ConversionQueueItem } from "../../contexts/ConversionQueueContext";
import { BookWithThumbnail } from "../../types/LibraryTypes";
import type { TranslationKey } from "../../i18n";
import { IMAGE_BEARING_SOURCE_FORMATS } from "../../lib/lyceum/images/imagePresets";

/** The reader opens what the library does; a page of HTML or plain text stays in its folder. */
export function canOpenOutput(item: ConversionQueueItem) {
  return Boolean(item.outputHash && item.outputPath) && !["lyceum", "html", "txt", "md"].includes(item.targetFormat);
}

export function bookKey(book: BookWithThumbnail) {
  return `${book.fileHash}:${book.filePath}`;
}

const STATUS_LABEL_KEYS = {
  done: "conversion:status.done",
  error: "conversion:status.failed",
  canceled: "conversion:status.canceled",
  running: "conversion:status.running",
  pending: "conversion:status.pending",
} as const satisfies Record<ConversionQueueItem["status"], TranslationKey>;

export function statusLabel(item: ConversionQueueItem): TranslationKey {
  if (item.status === "error") return "conversion:status.failed";
  return STATUS_LABEL_KEYS[item.status];
}

const IMAGE_AWARE_TARGETS = new Set<ConversionOutputFormat>(["epub", "pdf", "azw3", "kfx"]);

/** Mirrors the main process default: the name of the original. */
export function defaultOutputBaseName(book: BookWithThumbnail) {
  const fileName = (book.filePath || book.fileName || book.title || "").split(/[\\/]/).pop() || "";
  return fileName.replace(/\.[^.]+$/, "") || book.title;
}

export function sourceFormatOf(book: BookWithThumbnail) {
  return (book.fileType || book.filePath.split(".").pop() || "").toLowerCase();
}

export function supportsImageOptions(book: BookWithThumbnail, target: ConversionOutputFormat) {
  return IMAGE_BEARING_SOURCE_FORMATS.has(sourceFormatOf(book)) && IMAGE_AWARE_TARGETS.has(target);
}
