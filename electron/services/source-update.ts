import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { sourceFingerprint } from "./source-fingerprint";

/**
 * Builds the installer from a folder with Lyceum's source code, so that a
 * change can be installed without the terminal and before it is published.
 */

/** Set by vite.config.ts; missing in tests and in the dev server. */
declare const __LYCEUM_SOURCE__: string | undefined;

export type SourceProblem = "no-tools" | "no-packager" | "no-space" | "dev-server";
export type SourceUpdateErrorCode = "invalid" | SourceProblem | "cancelled" | "failed";

export interface SourceUpdateCheck {
  /** The folder has Lyceum's source code. */
  valid: boolean;
  version?: string;
  /** The code differs from what this app was built from. */
  newer: boolean;
  /** Why it cannot be built now. */
  problem?: SourceProblem;
}

export class SourceUpdateError extends Error {
  constructor(readonly code: SourceUpdateErrorCode) {
    super(code);
    this.name = "SourceUpdateError";
  }
}

const GIGABYTE = 1024 ** 3;

/** Programs started from the app menu do not have the PATH of a terminal. */
function startShell(script: string, cwd: string) {
  const env: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" };
  // A build made from the app must not inherit the app's own settings.
  for (const name of ["ELECTRON_RUN_AS_NODE", "NODE_OPTIONS", "NODE_ENV", "LD_LIBRARY_PATH", "VITE_DEV_SERVER_URL"]) delete env[name];
  const setup = 'export PATH="$HOME/.local/bin:$PATH"; [ -s "$HOME/.nvm/nvm.sh" ] && ! command -v npm >/dev/null && . "$HOME/.nvm/nvm.sh"; ';
  // Its own group, so that cancelling also stops what npm started.
  return spawn("bash", ["-lc", setup + script], { cwd, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
}

function readVersion(folder: string): string | null {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(folder, "package.json"), "utf8")) as { name?: string; version?: string };
    const builder = fs.readFileSync(path.join(folder, "electron-builder.json5"), "utf8");
    return manifest.name === "lyceum" && manifest.version && builder.includes('"com.higino.lyceum"') ? manifest.version : null;
  } catch {
    return null;
  }
}

function runs(script: string, folder: string): Promise<boolean> {
  return new Promise((resolve) => {
    const child = startShell(script, folder);
    child.on("error", () => resolve(false));
    child.on("close", (code) => resolve(code === 0));
  });
}

/**
 * electron-builder's own packager is linked to libcrypt.so.1, which Fedora no
 * longer installs, and it calls rpmbuild. Without them the build only fails at the end.
 */
const PACKAGER = 'PATH="$PATH:/sbin:/usr/sbin"; ldconfig -p | grep -q "libcrypt\\.so\\.1 " && { ! command -v rpm || command -v rpmbuild; }';

/** The build empties dist-electron, which a running `npm run dev` is using. */
function devServerRuns(): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ port: 5173, host: "localhost" });
    const answer = (runs: boolean) => { socket.destroy(); resolve(runs); };
    socket.setTimeout(800, () => answer(false));
    socket.once("connect", () => answer(true));
    socket.once("error", () => answer(false));
  });
}

async function findProblem(folder: string): Promise<SourceProblem | undefined> {
  const needed = (fs.existsSync(path.join(folder, "node_modules")) ? 2 : 4) * GIGABYTE;
  const disk = await fs.promises.statfs(folder);
  if (disk.bavail * disk.bsize < needed) return "no-space";
  if (await devServerRuns()) return "dev-server";
  if (!await runs("command -v npm && command -v node", folder)) return "no-tools";
  return await runs(PACKAGER, folder) ? undefined : "no-packager";
}

export async function checkSourceFolder(folder: string): Promise<SourceUpdateCheck> {
  const version = readVersion(folder);
  if (!version) return { valid: false, newer: false };
  const built = typeof __LYCEUM_SOURCE__ === "string" ? __LYCEUM_SOURCE__ : null;
  let newer: boolean;
  try {
    newer = sourceFingerprint(folder) !== built;
  } catch {
    return { valid: false, newer: false };
  }
  return { valid: true, version, newer, problem: await findProblem(folder) };
}

function newestPackage(folder: string, kind: string, since: number): string | null {
  const files = fs.existsSync(folder) ? fs.readdirSync(folder).filter((name) => name.endsWith(`.${kind}`)).map((name) => path.join(folder, name)) : [];
  return files.filter((file) => fs.statSync(file).mtimeMs >= since).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0] ?? null;
}

let cancelBuild: (() => void) | null = null;
export function cancelSourceBuild() {
  cancelBuild?.();
}

/** Builds the package and gives its path. `onOutput` gets the log as it is written. */
export async function buildFromSource(folder: string, kind: "rpm" | "deb", onOutput: (text: string) => void): Promise<{ file: string; version: string }> {
  const { valid, version, problem } = await checkSourceFolder(folder);
  if (!valid || !version) throw new SourceUpdateError("invalid");
  if (problem) throw new SourceUpdateError(problem);

  const started = Date.now() - 2000;
  const install = fs.existsSync(path.join(folder, "node_modules")) ? "" : "npm ci --no-audit --no-fund && ";
  // Low priority and half of the processor: the computer stays usable. The
  // package is installed right here, so it is not worth the 3 GB of memory of xz.
  const threads = Math.max(1, Math.floor(os.cpus().length / 2));
  const script = `export UV_THREADPOOL_SIZE=${threads} RAYON_NUM_THREADS=${threads}; ${install}nice -n 10 npm run build && nice -n 10 npx electron-builder --linux ${kind} -c.compression=normal -c.${kind}.compression=${kind === "rpm" ? "gzip" : "gz"} --publish never`;
  const child = startShell(script, folder);
  let cancelled = false;
  cancelBuild = () => {
    cancelled = true;
    try {
      if (child.pid) process.kill(-child.pid, "SIGTERM");
    } catch {
      // It had just finished.
    }
  };
  try {
    child.stdout.on("data", (chunk: Buffer) => onOutput(chunk.toString("utf8")));
    child.stderr.on("data", (chunk: Buffer) => onOutput(chunk.toString("utf8")));
    const code = await new Promise<number | null>((resolve, reject) => {
      child.on("error", reject);
      child.on("close", resolve);
    });
    if (cancelled) throw new SourceUpdateError("cancelled");
    const file = code === 0 ? newestPackage(path.join(folder, "release", version), kind, started) : null;
    if (!file) throw new SourceUpdateError("failed");
    return { file, version };
  } finally {
    cancelBuild = null;
  }
}
