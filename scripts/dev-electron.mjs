import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ensureNodeNative, localBin, run } from "./native-runtime.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let child;
let forwardedSignal;

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    forwardedSignal = signal;
    if (child && !child.killed) child.kill(signal);
  });
}

try {
  run(process.execPath, ["scripts/prepare-pdfjs.mjs"]);
  run(process.execPath, ["scripts/verify-pdfjs-assets.mjs"]);
  run(process.execPath, ["scripts/ensure-engines.mjs"]);
  ensureNodeNative();

  child = spawn(localBin("vite"), [], { cwd: root, stdio: "inherit" });
  const exit = await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code, signal) => resolve({ code, signal }));
  });
  if (exit.code && exit.code !== 0 && !forwardedSignal) process.exitCode = exit.code;
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}

if (forwardedSignal) process.exitCode = forwardedSignal === "SIGINT" ? 130 : 143;
