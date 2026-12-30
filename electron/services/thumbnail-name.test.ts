import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { coverHash } from "../../src/features/library/cover/coverVersions";
import { findThumbnailByHash, newThumbnailName } from "./book-file-basics";

it("names the cover of a whole book in a way that the screens and the files are found by", () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "lyceum-cover-name-"));
  try {
    const cover = path.join(folder, newThumbnailName());
    fs.writeFileSync(cover, "");
    const hash = coverHash(cover);
    expect(hash).toBeDefined();
    expect(findThumbnailByHash(folder, hash!)).toBe(cover);
    expect(newThumbnailName()).not.toBe(path.basename(cover));
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});
