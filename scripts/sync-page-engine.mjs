/**
 * Builds the page engine (lyceum-reader, from the separate lyceum-convert
 * project) for this machine and puts it in resources/page-engine, which is not
 * versioned: without it the app does not offer to read books as pages.
 *
 *   node scripts/sync-page-engine.mjs [PATH_TO_LYCEUM_CONVERT]
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.resolve(process.argv[2] || path.join(root, "..", "lyceum-convert"));
const output = path.join(root, "resources", "page-engine");
const name = process.platform === "win32" ? "lyceum-reader.exe" : "lyceum-reader";
const target = process.env.CARGO_TARGET_DIR || path.join(source, "target");
const jobs = String(Math.max(1, Math.floor(os.cpus().length / 2)));

execFileSync("cargo", ["build", "--release", "-p", "lyceum-reader", "-j", jobs], { cwd: source, stdio: "inherit" });
fs.mkdirSync(output, { recursive: true });
// Renamed into place: a running app keeps the engine it has open.
const staged = path.join(output, `${name}.new`);
fs.copyFileSync(path.join(target, "release", name), staged);
fs.chmodSync(staged, 0o755);
fs.renameSync(staged, path.join(output, name));
console.log(`Page engine ready in ${output}`);
