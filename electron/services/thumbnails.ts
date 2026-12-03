/** Book covers stored under userData/thumbnails and served as thumb://<hash>. */
import path from "node:path";
import { listReferencedThumbnailPaths } from "../local-database";
import { findThumbnailByHash as findThumbnailFileByHash, pruneOrphanThumbnails } from "./document-processing";
import { generateThumbnailInWorker } from "../workers/processingClient";
import fs from "fs";

import { getUsbDetailsCache } from "./usb-devices";
import { SHA256_HEX_PATTERN, THUMBNAILS_DIR, isPathWithin } from "./file-service";

export async function generateThumbnail(
  filePath: string,
  fileHash: string,
  force = false,
  fileType: "pdf" | "epub" | "cbz" | "azw3" | "kfx" = "pdf",
): Promise<string | null> {
  return generateThumbnailInWorker(filePath, fileHash, {
    thumbnailsDir: THUMBNAILS_DIR(),
    force,
    fileType,
    logPrefix: "[Main]",
  });
}

function getThumbnailHashFromPath(thumbnailPath: string): string | null {
  const baseName = path.basename(thumbnailPath, path.extname(thumbnailPath));
  const [candidate] = baseName.split("-");
  return candidate && SHA256_HEX_PATTERN.test(candidate) ? candidate : null;
}

export function findThumbnailByHash(thumbnailsDir: string, fileHash: string): string | null {
  if (!SHA256_HEX_PATTERN.test(fileHash)) return null;
  return findThumbnailFileByHash(thumbnailsDir, fileHash);
}

/** Once per launch, off the startup path: drop covers nothing points to. */
export function scheduleThumbnailPrune() {
  setTimeout(() => {
    void (async () => {
      try {
        const documentReferences = listReferencedThumbnailPaths();
        // An empty library more likely means a failed load than no books: keep everything.
        if (documentReferences.length === 0) return;
        const referencedPaths = [
          ...documentReferences,
          ...Array.from(getUsbDetailsCache().values(), (entry) => entry.thumbnailPath),
        ];
        const result = await pruneOrphanThumbnails({ thumbnailsDir: THUMBNAILS_DIR(), referencedPaths });
        if (result.removed > 0) {
          console.log(`[Thumbnails] Removed ${result.removed} orphan thumbnails (${Math.round(result.freedBytes / 1024)} KB)`);
        }
      } catch (error) {
        console.warn("[Thumbnails] Orphan cleanup failed:", error);
      }
    })();
  }, 2 * 60 * 1000).unref?.();
}

export function resolveThumbnailUrl(thumbnailPath: string): string | null {
  if (!thumbnailPath) return null;

  const thumbnailsDir = THUMBNAILS_DIR();
  const normalizedThumbnailPath = path.resolve(thumbnailPath);

  if (!isPathWithin(thumbnailsDir, normalizedThumbnailPath)) {
    return null;
  }

  const hash = getThumbnailHashFromPath(normalizedThumbnailPath);
  if (!hash) return null;

  // Verify the file actually exists (the recorded path first: no folder scan).
  const existing = fs.existsSync(normalizedThumbnailPath)
    ? normalizedThumbnailPath
    : findThumbnailByHash(thumbnailsDir, hash);
  if (!existing) return null;

  return `thumb://${hash}`;
}
