/**
 * Downloads the engines Lyceum ships, from the releases of lyceum-cli, into
 * resources/: the page engine (books that are not PDFs, set as pages) and the
 * WebAssembly converter. Neither is versioned here. The version and the
 * checksums are fixed in scripts/engines.json, so a build is reproducible.
 *
 *   node scripts/fetch-engines.mjs [linux-x64|win32-x64]
 *
 * To work on the engines themselves use sync-page-engine.mjs and
 * sync-convert-engine.mjs, which build them from the sources.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "scripts", "engines.json"), "utf8"));
const platform = process.argv[2] || `${process.platform}-x64`;
const reader = manifest.reader[platform];
if (!reader) throw new Error(`No page engine for ${platform}: there is ${Object.keys(manifest.reader).join(", ")}`);

/** The file of the release, unpacked into a folder of its own. */
async function unpack({ file, sha256 }, folder) {
  const url = `${manifest.repository}/releases/download/v${manifest.version}/${file}`;
  let bytes;
  for (let attempt = 1; !bytes; attempt += 1) {
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      bytes = Buffer.from(await response.arrayBuffer());
    } catch (error) {
      if (attempt === 4) throw new Error(`${url}: ${error.message}`);
      await new Promise((resolve) => setTimeout(resolve, attempt * 2000));
    }
  }
  const found = createHash("sha256").update(bytes).digest("hex");
  if (found !== sha256) throw new Error(`${file} is not the expected file (sha256 ${found})`);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, file), bytes);
  // Windows and macOS carry a tar that also opens zip files.
  const tar = process.platform === "win32" ? path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe") : "tar";
  if (file.endsWith(".zip") && process.platform === "linux") execFileSync("unzip", ["-q", file], { cwd: folder });
  else execFileSync(tar, ["-xf", file], { cwd: folder });
  return folder;
}

function find(folder, name) {
  const found = fs.readdirSync(folder, { recursive: true }).map(String).find((entry) => path.basename(entry) === name);
  if (!found) throw new Error(`${name} is not in the package`);
  return path.join(folder, found);
}

/** Renamed into place: a running app keeps the file it has open. */
function put(source, target) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(source, `${target}.new`);
  if (!target.endsWith(".cjs") && !target.endsWith(".wasm")) fs.chmodSync(`${target}.new`, 0o755);
  fs.renameSync(`${target}.new`, target);
}

const staging = fs.mkdtempSync(path.join(os.tmpdir(), "lyceum-engines-"));
try {
  const binary = platform.startsWith("win32") ? "lyceum-reader.exe" : "lyceum-reader";
  put(find(await unpack(reader, path.join(staging, "reader")), binary), path.join(root, "resources", "page-engine", binary));

  const converter = path.join(root, "resources", "convert-engine");
  const wasm = await unpack(manifest.converter, path.join(staging, "converter"));
  // .cjs: the glue is CommonJS and this package is not.
  put(find(wasm, "lyceum_wasm.js"), path.join(converter, "lyceum_wasm.cjs"));
  put(find(wasm, "lyceum_wasm_bg.wasm"), path.join(converter, "lyceum_wasm_bg.wasm"));
  // What it reads, writes and takes, so the app knows without loading it.
  const engine = createRequire(import.meta.url)(path.join(converter, "lyceum_wasm.cjs"));
  const capabilities = { formats: JSON.parse(engine.formats()), choices: JSON.parse(engine.choices()) };
  fs.writeFileSync(path.join(converter, "capabilities.json"), `${JSON.stringify(capabilities, null, 2)}\n`);
} finally {
  fs.rmSync(staging, { recursive: true, force: true });
}
console.log(`Engines ${manifest.version} for ${platform} ready in resources/`);
