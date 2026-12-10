/** Where the CLI runs from: version, built Electron entry and development Electron. */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

declare const __LYCEUM_VERSION__: string | undefined;

function cliDirectory(): string {
  try {
    return path.dirname(fileURLToPath(import.meta.url));
  } catch {
    return process.cwd();
  }
}

function findUp(start: string, relative: string, levels = 4): string | undefined {
  let current = start;
  for (let level = 0; level <= levels; level += 1) {
    const candidate = path.join(current, relative);
    if (fs.existsSync(candidate)) return candidate;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return undefined;
}

export function cliVersion(): string {
  if (typeof __LYCEUM_VERSION__ === "string" && __LYCEUM_VERSION__) return __LYCEUM_VERSION__;
  const manifest = findUp(cliDirectory(), "package.json");
  if (manifest) {
    try {
      const parsed = JSON.parse(fs.readFileSync(manifest, "utf8")) as { version?: string };
      if (parsed.version) return parsed.version;
    } catch {
      // fall through
    }
  }
  return "0.0.0";
}

/** The desktop app's built main entry (dist-electron/main.js), for a bare Electron binary. */
export function builtElectronEntry(): string | undefined {
  return findUp(cliDirectory(), path.join("dist-electron", "main.js"));
}

/**
 * Electron from node_modules (development trees only; the app does not ship
 * the npm package). Reads the package's path.txt the way its index.js does,
 * without loading the package.
 */
export function developmentElectronBinary(): string | undefined {
  try {
    const require = createRequire(import.meta.url);
    const packageDir = path.dirname(require.resolve("electron/package.json"));
    const relative = fs.readFileSync(path.join(packageDir, "path.txt"), "utf8").trim();
    const binary = process.env.ELECTRON_OVERRIDE_DIST_PATH
      ? path.join(process.env.ELECTRON_OVERRIDE_DIST_PATH, relative)
      : path.join(packageDir, "dist", relative);
    return fs.existsSync(binary) ? binary : undefined;
  } catch {
    return undefined;
  }
}
