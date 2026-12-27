import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sourceFingerprint } from "./source-fingerprint";
import { checkSourceFolder } from "./source-update";

let folder: string;
beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "lyceum-source-"));
  for (const [file, text] of Object.entries({ "package.json": '{"name":"lyceum","version":"9.9.9"}', "package-lock.json": "{}", "index.html": "", "electron-builder.json5": '{ "appId": "com.higino.lyceum" }', "src/a/b.ts": "1", "electron/main.ts": "2" })) {
    fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
    fs.writeFileSync(path.join(folder, file), text);
  }
});
afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

describe("source folder", () => {
  it("recognizes Lyceum's code and refuses anything else", async () => {
    expect(await checkSourceFolder(folder)).toMatchObject({ valid: true, version: "9.9.9", newer: true });
    fs.writeFileSync(path.join(folder, "package.json"), '{"name":"other","version":"9.9.9"}');
    expect(await checkSourceFolder(folder)).toEqual({ valid: false, newer: false });
  });

  it("changes with the content and the names of the files, and not with their dates", () => {
    const before = sourceFingerprint(folder);
    fs.utimesSync(path.join(folder, "src/a/b.ts"), 1, 1);
    expect(sourceFingerprint(folder)).toBe(before);
    fs.renameSync(path.join(folder, "src/a/b.ts"), path.join(folder, "src/a/c.ts"));
    expect(sourceFingerprint(folder)).not.toBe(before);
  });
});
