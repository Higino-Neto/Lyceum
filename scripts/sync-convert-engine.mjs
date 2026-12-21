/**
 * Builds the WebAssembly converter (lyceum-convert, a separate project) and
 * puts it in resources/convert-engine, which is not versioned: without it the
 * app simply does not offer the new converter.
 *
 *   node scripts/sync-convert-engine.mjs [PATH_TO_LYCEUM_CONVERT]
 *
 * Needs a Rust toolchain with the wasm32-unknown-unknown target (RUSTC may
 * point at one) and wasm-bindgen of the version in its Cargo.lock
 * (WASM_BINDGEN may point at it).
 */
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.resolve(process.argv[2] || path.join(root, "..", "lyceum-convert"));
const output = path.join(root, "resources", "convert-engine");
const target = process.env.CARGO_TARGET_DIR || path.join(source, "target");
const jobs = String(Math.max(1, Math.floor(os.cpus().length / 2)));
const run = (command, args) => execFileSync(command, args, { cwd: source, stdio: "inherit" });

// The "wasm" profile links the whole program at once: a smaller file, as fast.
const profile = fs.readFileSync(path.join(source, "Cargo.toml"), "utf8").includes("[profile.wasm]") ? "wasm" : "release";
run("cargo", ["build", "-p", "lyceum-wasm", "--target", "wasm32-unknown-unknown", "--profile", profile, "-j", jobs]);
const staging = fs.mkdtempSync(path.join(os.tmpdir(), "lyceum-engine-"));
try {
  run(process.env.WASM_BINDGEN || "wasm-bindgen", [
    "--target", "nodejs", "--no-typescript", "--out-dir", staging,
    path.join(target, "wasm32-unknown-unknown", profile, "lyceum_wasm.wasm"),
  ]);
  fs.mkdirSync(output, { recursive: true });
  // .cjs: the glue is CommonJS and this package is not.
  fs.copyFileSync(path.join(staging, "lyceum_wasm.js"), path.join(output, "lyceum_wasm.cjs"));
  fs.copyFileSync(path.join(staging, "lyceum_wasm_bg.wasm"), path.join(output, "lyceum_wasm_bg.wasm"));
} finally {
  fs.rmSync(staging, { recursive: true, force: true });
}
// What it reads, writes and takes, so the app knows without loading it.
const engine = createRequire(import.meta.url)(path.join(output, "lyceum_wasm.cjs"));
const capabilities = { formats: JSON.parse(engine.formats()), choices: JSON.parse(engine.choices()) };
fs.writeFileSync(path.join(output, "capabilities.json"), `${JSON.stringify(capabilities, null, 2)}\n`);
console.log(`Converter ready in ${output}`);
