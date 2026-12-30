/**
 * Opens a packaged Lyceum with its built-in smoke test (electron/app/smoke-test.ts):
 * the main process starts, SQLite, the native modules, the worker and the engines load.
 *
 *   node scripts/release/smoke-packaged.mjs <executable>
 *
 * It runs in a home folder of its own, so it never touches a real library, nor
 * the file associations of whoever runs it.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TIMEOUT_MS = 90_000;
const executable = path.resolve(process.argv[2] ?? "");
if (!process.argv[2] || !fs.existsSync(executable)) throw new Error(`No packaged app at ${executable}`);

const home = fs.mkdtempSync(path.join(os.tmpdir(), "lyceum-smoke-"));
const report = path.join(home, "report.json");
const folder = (name) => {
  const target = path.join(home, name);
  fs.mkdirSync(target, { recursive: true });
  return target;
};

const args = [`--user-data-dir=${folder("profile")}`];
// No screen is needed, and none is taken from whoever runs it. The unpacked
// folder has no setuid sandbox helper; the installed packages do.
if (process.platform === "linux") args.push("--ozone-platform=headless", "--no-sandbox");

const child = spawn(executable, args, {
  stdio: ["ignore", "inherit", "inherit"],
  env: {
    ...process.env,
    LYCEUM_SMOKE_TEST: "1",
    LYCEUM_SMOKE_TEST_REPORT: report,
    ...(process.platform === "win32"
      ? { APPDATA: folder("roaming"), LOCALAPPDATA: folder("local") }
      : { HOME: home, XDG_CONFIG_HOME: folder("config"), XDG_DATA_HOME: folder("data"), XDG_CACHE_HOME: folder("cache"), XDG_STATE_HOME: folder("state") }),
  },
});

const problem = await new Promise((resolve) => {
  const timer = setTimeout(() => {
    child.kill("SIGKILL");
    resolve(`it did not finish within ${TIMEOUT_MS / 1000} seconds`);
  }, TIMEOUT_MS);
  child.once("error", (error) => { clearTimeout(timer); resolve(error.message); });
  child.once("exit", (code, signal) => { clearTimeout(timer); resolve(code === 0 ? null : `it ended with ${signal ?? `code ${code}`}`); });
});

const text = fs.existsSync(report) ? fs.readFileSync(report, "utf8") : null;
const passed = !problem && text !== null && JSON.parse(text).ok === true;
console.log(text ?? "No report was written: the app stopped before the smoke test.");
try {
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
} catch (error) {
  console.warn(`Could not remove ${home}: ${error.message}`);
}
if (!passed) {
  console.error(`Packaged smoke test failed: ${problem ?? "the report is not ok"}`);
  process.exit(1);
}
console.log("Packaged smoke test passed.");
