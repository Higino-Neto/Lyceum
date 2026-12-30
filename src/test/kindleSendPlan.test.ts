import { describe, expect, it } from "vitest";
import {
  bestFileOfEachBook,
  isEmailPlanSendable,
  maxAttachmentBytesForMessage,
  maxEmailAttachmentBytes,
  planEmailBook,
  planUsbBook,
} from "../features/kindle/kindleSendPlan";

const MB = 1024 * 1024;
const email = { pdfAsEpub: false, compressImages: false, maxBytes: 18 * MB };

describe("Kindle send plan", () => {
  it("accounts for base64 when sizing e-mail attachments", () => {
    // A 25 MB message limit only fits ~18.7 MB of file...
    expect(maxAttachmentBytesForMessage(25 * MB)).toBeLessThan(19 * MB);
    expect(maxAttachmentBytesForMessage(25 * MB) * (4 / 3)).toBeLessThan(25 * MB);
    // ...but Gmail caps the file itself at 25 MB (its transports take 35 MB encoded).
    expect(maxEmailAttachmentBytes("gmail")).toBe(25 * MB);
    expect(maxEmailAttachmentBytes("outlook")).toBe(maxAttachmentBytesForMessage(20 * MB));
    expect(maxEmailAttachmentBytes("custom")).toBe(maxAttachmentBytesForMessage(50 * MB));
  });

  it("converts Kindle-only formats to EPUB for e-mail instead of refusing them", () => {
    expect(planEmailBook("azw3", MB, email)).toMatchObject({ action: "convert", target: "epub" });
    expect(planEmailBook("mobi", MB, email)).toMatchObject({ action: "convert", target: "epub" });
    expect(planEmailBook("cbz", MB, email)).toMatchObject({ action: "convert", target: "pdf" });
    expect(planEmailBook("kfx", MB, email)).toEqual({ action: "unsupported", reason: "kfx-email" });
  });

  it("blocks oversized files unless images can be shrunk", () => {
    const big = 30 * MB;
    const epub = planEmailBook("epub", big, email);
    expect(epub).toEqual({ action: "send", target: "epub", tooLarge: true });
    expect(isEmailPlanSendable(epub)).toBe(false);
    expect(planEmailBook("epub", big, { ...email, compressImages: true })).toMatchObject({ action: "convert", target: "epub", rebuild: true });
    // A PDF can't be shrunk losslessly here; converting it to EPUB is the user's call.
    expect(planEmailBook("pdf", big, { ...email, compressImages: true })).toMatchObject({ action: "send", tooLarge: true });
    expect(planEmailBook("pdf", big, { ...email, pdfAsEpub: true })).toMatchObject({ action: "convert", target: "epub" });
  });

  it("sends each book once, in the format that arrives best", () => {
    const file = (fileHash: string, fileType: string, libraryBookId?: string) => ({ fileHash, fileType, libraryBookId });
    const files = [file("a", "pdf", "one"), file("b", "epub", "one"), file("c", "azw3", "one"), file("d", "pdf")];
    expect(bestFileOfEachBook(files, true).map((item) => item.fileHash)).toEqual(["c", "d"]);
    expect(bestFileOfEachBook(files, false).map((item) => item.fileHash)).toEqual(["b", "d"]);
  });

  it("plans USB copies and conversions", () => {
    expect(planUsbBook("epub", { convertToAzw3: true })).toEqual({ action: "convert", target: "azw3" });
    expect(planUsbBook("docx", { convertToAzw3: true })).toEqual({ action: "convert", target: "azw3" });
    expect(planUsbBook("azw3", { convertToAzw3: true })).toEqual({ action: "copy", target: "azw3" });
    expect(planUsbBook("pdf", { convertToAzw3: false })).toEqual({ action: "copy", target: "pdf" });
    expect(planUsbBook("epub", { convertToAzw3: false })).toEqual({ action: "unsupported", reason: "needs-azw3" });
    expect(planUsbBook("xyz", { convertToAzw3: true })).toEqual({ action: "unsupported", reason: "unsupported-format" });
  });

  it("sends each e-reader what it opens, and turns the rest into EPUB", () => {
    const to = (format: string, device: "kobo" | "ereader") => planUsbBook(format, { convertToAzw3: true, device });
    expect(to("epub", "kobo")).toEqual({ action: "copy", target: "epub" });
    expect(to("cbz", "kobo")).toEqual({ action: "copy", target: "cbz" });
    expect(to("cbz", "ereader")).toEqual({ action: "convert", target: "epub" });
    expect(to("azw3", "kobo")).toEqual({ action: "convert", target: "epub" });
    expect(to("kfx", "kobo")).toEqual({ action: "unsupported", reason: "unsupported-format" });
    expect(planUsbBook("epub", { convertToAzw3: true, device: "kindle" })).toEqual({ action: "convert", target: "azw3" });
  });
});
