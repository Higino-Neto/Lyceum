import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function commandPath(name) {
  return path.join(root, "node_modules", ".bin", process.platform === "win32" ? `${name}.cmd` : name);
}

export function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: "inherit",
    ...options,
    shell: options.shell ?? (process.platform === "win32" && command.toLowerCase().endsWith(".cmd")),
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${path.basename(command)} exited with status ${result.status}`);
  }
}

function nodeBindingWorks() {
  const result = spawnSync(process.execPath, [
    "-e",
    "const Database=require('better-sqlite3');const db=new Database(':memory:');db.close()",
  ], { cwd: root, stdio: "ignore" });
  return result.status === 0;
}

// better-sqlite3 13+ is built on N-API: one binary loads in Node.js (tests,
// tooling) and in Electron, so it no longer has to be swapped per runtime.
export function ensureNodeNative() {
  if (nodeBindingWorks()) return;
  console.log("[native-runtime] Rebuilding better-sqlite3 for the host Node.js ABI...");
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  run(npm, ["rebuild", "better-sqlite3"]);
  if (!nodeBindingWorks()) throw new Error("better-sqlite3 still cannot load in Node.js after rebuild");
}

export function localBin(name) {
  return commandPath(name);
}
