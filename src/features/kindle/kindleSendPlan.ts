/**
 * What happens to each book when it is sent to a Kindle, by USB or by e-mail.
 *
 * Pure and dependency-free: the send panel uses it to show the plan before
 * anything runs, and the main process uses the same rules to execute it, so
 * the preview and the real send can never disagree.
 */
import { bookKeyOf } from "../../core/library/library-books";

/** Read by the Kindle as-is when copied over USB. */
export const USB_DIRECT_FORMATS = new Set(["azw3", "azw", "mobi", "prc", "kfx", "pdf", "txt"]);
/** Lyceum can convert these to AZW3 for USB. */
export const USB_CONVERTIBLE_FORMATS = new Set(["pdf", "epub", "txt", "html", "cbz", "cbr", "docx", "fb2"]);

/** Accepted by Amazon's Send to Kindle e-mail service and sent untouched. */
export const EMAIL_DIRECT_FORMATS = new Set(["epub", "pdf", "docx", "doc", "rtf"]);
/** Rejected (or poorly handled) by Amazon by e-mail; Lyceum converts them to EPUB first. */
export const EMAIL_TO_EPUB_FORMATS = new Set(["mobi", "azw", "azw3", "prc", "fb2", "txt", "html", "htm"]);
/** Comics: sent as PDF (one page per image). */
export const EMAIL_TO_PDF_FORMATS = new Set(["cbz", "cbr"]);

export type KindleSendMode = "usb" | "email";

export type KindleSendStage =
  | "queued"
  | "preparing"
  | "converting"
  | "validating"
  | "pageNumbers"
  | "copying"
  | "cover"
  | "sending"
  | "cleaning"
  | "done";

export type KindleSendErrorCode =
  | "source-missing"
  | "unsupported-format"
  | "kfx-email"
  | "needs-azw3"
  | "invalid-azw3"
  | "too-large"
  | "canceled"
  | "no-device"
  | "copy-failed"
  | "conversion-failed"
  | "not-configured"
  | "google-not-connected"
  | "smtp-app-password"
  | "smtp-auth"
  | "smtp-connection"
  | "smtp-too-large"
  | "invalid-kindle-address"
  | "invalid-sender"
  | "unknown";

export interface KindleSendError {
  code: KindleSendErrorCode;
  params?: Record<string, string | number>;
  /** Raw technical detail (server reply, exception text) shown under the message. */
  detail?: string;
}

export type UsbPlan =
  | { action: "copy"; target: string }
  | { action: "convert"; target: "azw3" | "epub" }
  | { action: "unsupported"; reason: "needs-azw3" | "unsupported-format" };

export function normalizeBookFormat(format: string | null | undefined): string {
  return (format || "").toLowerCase().replace(/^\./, "");
}

const KINDLE_FIRST = ["azw3", "kfx", "azw", "mobi", "prc", "epub", "docx", "fb2", "html", "txt", "pdf"];
const EPUB_FIRST = ["epub", "azw3", "azw", "mobi", "prc", "docx", "fb2", "html", "txt", "pdf"];

/** A device wants each book once: of its formats, the one that arrives best. */
export function bestFileOfEachBook<T extends { fileHash: string; libraryBookId?: string | null; fileType?: string | null }>(files: readonly T[], toKindleByUsb: boolean): T[] {
  const order = toKindleByUsb ? KINDLE_FIRST : EPUB_FIRST;
  const rank = (file: T) => {
    const at = order.indexOf(normalizeBookFormat(file.fileType));
    return at < 0 ? order.length : at;
  };
  const best = new Map<string, T>();
  for (const file of files) {
    const key = bookKeyOf(file);
    const other = best.get(key);
    if (!other || rank(file) < rank(other)) best.set(key, file);
  }
  return [...best.values()];
}

export type EreaderKind = "kindle" | "kobo" | "ereader";

/** Read as they are by a Kobo, and by the other e-readers. */
export const READER_DIRECT_FORMATS: Record<Exclude<EreaderKind, "kindle">, ReadonlySet<string>> = {
  kobo: new Set(["epub", "pdf", "mobi", "txt", "html", "rtf", "cbz", "cbr"]),
  ereader: new Set(["epub", "pdf", "mobi", "txt", "fb2"]),
};
/** What those e-readers do not read, and Lyceum turns into EPUB. */
export const READER_CONVERTIBLE_FORMATS: ReadonlySet<string> = new Set(["azw3", "azw", "prc", "mobi", "docx", "fb2", "html", "cbz", "cbr"]);

export function planUsbBook(format: string, options: { convertToAzw3: boolean; device?: EreaderKind }): UsbPlan {
  const value = normalizeBookFormat(format);
  if (options.device && options.device !== "kindle") {
    if (READER_DIRECT_FORMATS[options.device].has(value)) return { action: "copy", target: value };
    if (READER_CONVERTIBLE_FORMATS.has(value)) return { action: "convert", target: "epub" };
    return { action: "unsupported", reason: "unsupported-format" };
  }
  if (options.convertToAzw3 && value !== "azw3" && USB_CONVERTIBLE_FORMATS.has(value)) {
    return { action: "convert", target: "azw3" };
  }
  if (USB_DIRECT_FORMATS.has(value)) return { action: "copy", target: value };
  if (USB_CONVERTIBLE_FORMATS.has(value)) return { action: "unsupported", reason: "needs-azw3" };
  return { action: "unsupported", reason: "unsupported-format" };
}

export interface EmailPlanOptions {
  /** Convert PDFs to reflowable EPUB instead of sending the original layout. */
  pdfAsEpub: boolean;
  /** Downscale/recompress images while converting, and rebuild oversized EPUBs. */
  compressImages: boolean;
  /** Largest attachment the configured account can send (already base64-adjusted). */
  maxBytes: number;
}

export type EmailPlan =
  | { action: "send"; target: string; tooLarge: boolean }
  | { action: "convert"; target: "epub" | "pdf"; compress: boolean; rebuild?: boolean }
  | { action: "unsupported"; reason: "kfx-email" | "unsupported-format" };

export function planEmailBook(format: string, sizeBytes: number | null | undefined, options: EmailPlanOptions): EmailPlan {
  const value = normalizeBookFormat(format);
  if (value === "kfx" || value === "azw4") return { action: "unsupported", reason: "kfx-email" };
  if (EMAIL_TO_PDF_FORMATS.has(value)) return { action: "convert", target: "pdf", compress: options.compressImages };
  if (value === "pdf" && options.pdfAsEpub) return { action: "convert", target: "epub", compress: options.compressImages };
  if (EMAIL_TO_EPUB_FORMATS.has(value)) return { action: "convert", target: "epub", compress: options.compressImages };
  if (EMAIL_DIRECT_FORMATS.has(value)) {
    const tooLarge = (sizeBytes || 0) > options.maxBytes;
    // An oversized EPUB can usually be rescued by recompressing its images.
    if (tooLarge && value === "epub" && options.compressImages) {
      return { action: "convert", target: "epub", compress: true, rebuild: true };
    }
    return { action: "send", target: value, tooLarge };
  }
  return { action: "unsupported", reason: "unsupported-format" };
}

export function isEmailPlanSendable(plan: EmailPlan): boolean {
  return plan.action === "convert" || (plan.action === "send" && !plan.tooLarge);
}

export function isUsbPlanSendable(plan: UsbPlan): boolean {
  return plan.action !== "unsupported";
}

const MB = 1024 * 1024;

/**
 * Size limits per provider. Some providers cap the *file* (what the user sees
 * as "25 MB of attachments"); others cap the whole encoded message.
 *
 * Gmail caps attachments at 25 MB of file data and its transports are sized
 * for that: smtp.gmail.com advertises `SIZE 35882577` and the Gmail API upload
 * endpoint takes 35 MB raw messages, which is exactly a base64-encoded 25 MB
 * file plus headers. So Gmail must not be shrunk by the base64 overhead.
 */
type EmailLimit = { attachmentBytes: number } | { messageBytes: number };

export const EMAIL_LIMITS: Record<string, EmailLimit> = {
  gmail: { attachmentBytes: 25 * MB },
  outlook: { messageBytes: 20 * MB },
  icloud: { messageBytes: 20 * MB },
  yahoo: { messageBytes: 25 * MB },
  custom: { messageBytes: 50 * MB },
};
/** Amazon's Send to Kindle e-mail cap. */
export const AMAZON_EMAIL_MESSAGE_LIMIT_BYTES = 50 * MB;

/**
 * Attachments travel base64-encoded (4/3 of their size) plus MIME headers, so
 * a message limit of N bytes only fits a file of ~3N/4.
 */
export function maxAttachmentBytesForMessage(messageBytes: number): number {
  return Math.floor((messageBytes * 3) / 4) - 64 * 1024;
}

export function maxEmailAttachmentBytes(provider: string | null | undefined): number {
  const limit: EmailLimit = EMAIL_LIMITS[provider || "custom"] ?? { messageBytes: AMAZON_EMAIL_MESSAGE_LIMIT_BYTES };
  const amazon = maxAttachmentBytesForMessage(AMAZON_EMAIL_MESSAGE_LIMIT_BYTES);
  const own = "attachmentBytes" in limit ? limit.attachmentBytes : maxAttachmentBytesForMessage(limit.messageBytes);
  return Math.min(own, amazon);
}

/** Image settings used when the user asks to shrink files for e-mail. */
export const EMAIL_COMPRESSED_IMAGES = {
  imagePreset: "custom" as const,
  imageMaxWidth: 1264,
  imageMaxHeight: 1680,
  imageQuality: 70,
};

/** Where the user approves senders and finds their @kindle.com address. */
export const AMAZON_PERSONAL_DOCUMENTS_URL = "https://www.amazon.com/mycd";
