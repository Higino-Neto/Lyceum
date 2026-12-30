import { describe, expect, it } from "vitest";
import { deviceMatches, type DeviceBookLike } from "./deviceMatches";

const book = (fileHash: string, title: string, more: Partial<DeviceBookLike> = {}): DeviceBookLike => ({ fileHash, title, ...more });

describe("deviceMatches", () => {
  const files = [
    book("a", "Jorge Luis Borges - Ficciones.epub", { author: "Jorge Luis Borges", fileType: "epub" }),
    book("b", "Dune", { author: "Frank Herbert", isbn: "9780441013593", fileType: "epub" }),
    book("c", "scan_0001.pdf", { fileName: "scan_0001.pdf", fileSize: 1200, fileType: "pdf" }),
    book("d", "Harry Potter 1", { author: "J. K. Rowling", fileType: "epub" }),
    book("e", "Whatever", { asin: "B000FC1PJI" }),
  ];
  const match = (device: DeviceBookLike) => deviceMatches([device], files).get(device.fileHash)?.fileHash;

  it("finds the same book in another format and under another name", () => {
    expect(match(book("usb:1", "Ficciones", { author: "Borges, Jorge Luis", fileType: "azw3" }))).toBe("a");
    expect(match(book("usb:2", "Dune (Dune Chronicles, Book 1)", { isbn: "0441013597" }))).toBe("b");
    expect(match(book("usb:7", "Dune / Being the first of the chronicles", { author: "F. Herbert" }))).toBe("b");
    expect(match(book("usb:3", "Other", { asin: "B000FC1PJI" }))).toBe("e");
    expect(match(book("usb:4", "No title", { fileName: "SCAN_0001.pdf", fileSize: 1200 }))).toBe("c");
  });

  it("does not take another volume, or another author, for it", () => {
    expect(match(book("usb:5", "Harry Potter 2", { author: "J. K. Rowling" }))).toBeUndefined();
    expect(match(book("usb:6", "Dune", { author: "Somebody Else" }))).toBeUndefined();
  });
});
