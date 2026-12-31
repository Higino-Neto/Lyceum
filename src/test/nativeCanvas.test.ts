import fs from "node:fs";
import { expect, it } from "vitest";

it("installs a single version of the native canvas", () => {
  // PDF.js carries its own copy when the version of the app does not suit it,
  // and two of them in one process crash the app while it draws PDF pages.
  const lock = JSON.parse(fs.readFileSync("package-lock.json", "utf8")) as { packages: Record<string, unknown> };
  expect(Object.keys(lock.packages).filter((name) => name.endsWith("node_modules/@napi-rs/canvas")))
    .toEqual(["node_modules/@napi-rs/canvas"]);
});
