#!/usr/bin/env node
// Entry for `npm link` / `npm install -g` from a checkout: runs the CLI on the
// system Node.js (>= 20). Build it first with `npm run build:cli`.
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

const entry = fileURLToPath(new URL("../dist-cli/lyceum.js", import.meta.url));
if (!existsSync(entry)) {
  process.stderr.write("lyceum: the command line is not built; run `npm run build:cli` in the Lyceum checkout.\n");
  process.exit(5);
}
await import(pathToFileURL(entry).href);
