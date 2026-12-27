import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const FOLDERS = ["src", "electron"];
const FILES = ["index.html", "package.json", "package-lock.json", "electron-builder.json5"];

/** A hash of Lyceum's own source: tells whether a folder has anything the installed app was not built from. */
export function sourceFingerprint(root: string): string {
  const files = [...FILES];
  for (const folder of FOLDERS) {
    for (const entry of fs.readdirSync(path.join(root, folder), { recursive: true, withFileTypes: true })) {
      if (entry.isFile()) files.push(path.relative(root, path.join(entry.parentPath, entry.name)));
    }
  }
  const hash = createHash("sha256");
  for (const file of files.sort()) hash.update(`${file}\0`).update(fs.readFileSync(path.join(root, file)));
  return hash.digest("hex").slice(0, 16);
}
