import { Capacitor } from "@capacitor/core";
import { resolveMobileBookUrl } from "../bookFileStorage";
import { nativePaths, supportsNativeFiles, webUrlFor } from "../platform/nativeFiles";
import type { MobileBook } from "../types";

/**
 * Local URL for a book's file, computed without a bridge round trip once the
 * app's files directory is known. Prefers the offline copy, then the original
 * in its folder (library by reference).
 */
export async function bookFileUrl(book: MobileBook): Promise<string | undefined> {
  if (supportsNativeFiles()) {
    if (book.storagePath) {
      const root = (await nativePaths()).files;
      return webUrlFor(book.storagePath.startsWith("/") ? book.storagePath : `${root}/${book.storagePath}`);
    }
    if (book.sourceUri) return webUrlFor(book.sourceUri);
  }
  if (!Capacitor.isNativePlatform() && book.dataUrl) return book.dataUrl;
  return resolveMobileBookUrl(book);
}
