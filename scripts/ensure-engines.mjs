/**
 * Puts the converter and page engines in resources/ when they are missing.
 *
 *   node scripts/ensure-engines.mjs [--local]
 *
 * They are not versioned, so a new clone or worktree starts without them, and
 * the app then falls back to its older reader and to fewer output formats.
 * They come from another worktree of this repository or, without --local, from
 * the release pinned in scripts/engines.json.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ENGINES = {
  "page-engine": [process.platform === "win32" ? "lyceum-reader.exe" : "lyceum-reader"],
  "convert-engine": ["lyceum_wasm.cjs", "lyceum_wasm_bg.wasm", "capabilities.json"],
};

export function missingEngines(root) {
  return Object.keys(ENGINES)
    .filter((engine) => !ENGINES[engine].every((file) => fs.existsSync(path.join(root, "resources", engine, file))));
}

/** Copies each missing engine from the first folder that has it whole; returns what is still missing. */
export function copyEngines(root, others) {
  for (const engine of missingEngines(root)) {
    const source = others.find((other) => !missingEngines(other).includes(engine));
    if (!source) continue;
    const target = path.join(root, "resources", engine);
    fs.mkdirSync(target, { recursive: true });
    for (const file of ENGINES[engine]) {
      // Renamed into place: a running app keeps the file it has open.
      const staged = path.join(target, `${file}.new`);
      fs.copyFileSync(path.join(source, "resources", engine, file), staged, fs.constants.COPYFILE_FICLONE);
      fs.renameSync(staged, path.join(target, file));
    }
    console.log(`[engines] ${engine} copied from ${source}`);
  }
  return missingEngines(root);
}

function otherWorktrees(root) {
  const result = spawnSync("git", ["worktree", "list", "--porcelain"], { cwd: root, encoding: "utf8" });
  if (result.status !== 0) return [];
  return result.stdout.split("\n")
    .filter((line) => line.startsWith("worktree "))
    .map((line) => path.resolve(line.slice("worktree ".length)))
    .filter((folder) => folder !== root);
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  let missing = missingEngines(root);
  if (missing.length > 0) missing = copyEngines(root, otherWorktrees(root));
  if (missing.length > 0 && !process.argv.includes("--local")) {
    console.log(`[engines] Downloading ${missing.join(" and ")}...`);
    spawnSync(process.execPath, [path.join(root, "scripts", "fetch-engines.mjs")], { cwd: root, stdio: "inherit" });
    missing = missingEngines(root);
  }
  // Not an error: the app opens without them, and may be built offline.
  if (missing.length > 0) {
    console.warn(`[engines] WARNING: no ${missing.join(" and no ")}. Books open in the older reader and some output formats are missing. Run: node scripts/fetch-engines.mjs`);
  }
}
