import { spawnSync } from "node:child_process";

// Electron 22 embeds Node 16. The main dependency set targets Node 18/20+, so the
// Legacy package is rebuilt with the last API-compatible lines that support Node 16.
const packages = [
  "better-sqlite3@8.7.0",
  "sharp@0.32.6",
  "chokidar@3.6.0",
  "tar@6.2.1",
  "jsdom@24.1.3",
];
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
// Do not compile against the runner's Node.js version. electron-builder rebuilds
// native modules for Electron 22 during packaging; compiling here would target
// Node 22 instead and requires a host-specific Visual Studio toolchain.
const result = spawnSync(npm, ["install", "--no-save", "--package-lock=false", "--ignore-scripts", ...packages], {
  stdio: "inherit",
  shell: process.platform === "win32",
});
if (result.error) throw result.error;
if (result.status !== 0) throw new Error(`Could not prepare Electron 22 dependencies (exit ${result.status})`);

// sharp's own binding is fetched during packaging, but the libvips DLLs it needs
// come from this script of sharp, skipped above. electron-after-pack.cjs puts
// them next to the binding; without them no cover or image works.
const libvips = spawnSync(process.execPath, ["install/libvips"], {
  cwd: "node_modules/sharp",
  stdio: "inherit",
  env: { ...process.env, npm_config_platform: "win32", npm_config_arch: "x64" },
});
if (libvips.error) throw libvips.error;
if (libvips.status !== 0) throw new Error(`Could not fetch libvips for sharp (exit ${libvips.status})`);
