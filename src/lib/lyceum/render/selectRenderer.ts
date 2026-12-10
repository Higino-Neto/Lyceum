/**
 * Picks the HTML -> PDF engine for headless use (command line, scripts).
 *
 * Order for `auto`:
 * 1. an explicit Electron/Lyceum binary (option or LYCEUM_ELECTRON_PATH);
 * 2. an explicit Chrome/Chromium binary (option, LYCEUM_CHROME_PATH or CHROME_PATH);
 * 3. the Electron running this process (CLI started through the app's bundled
 *    runtime with ELECTRON_RUN_AS_NODE);
 * 4. a development Electron next to the sources plus the built main entry;
 * 5. a system Chrome, Chromium, Edge or Brave found on PATH or in the usual
 *    install locations.
 * Electron comes first because it is the exact engine the desktop app uses.
 */
import fs from "node:fs";
import path from "node:path";
import { PdfRendererUnavailableError, type EnvironmentVariables, type HtmlToPdfRenderer } from "./ports";

export type PdfEngineChoice = "auto" | "electron" | "chromium";

export const PDF_ENGINE_CHOICES: readonly PdfEngineChoice[] = ["auto", "electron", "chromium"];

export interface PdfEngineRequest {
  engine?: PdfEngineChoice;
  electronPath?: string;
  chromePath?: string;
  /** Main entry for a bare Electron binary (development trees). */
  appEntry?: string;
  /** Development Electron executable (the binary of the electron npm package). */
  devElectronBinary?: string;
  offline?: boolean;
}

export interface PdfEngineEnvironment {
  env: EnvironmentVariables;
  platform: NodeJS.Platform;
  /** process.execPath when running under Electron, else undefined. */
  electronExecPath?: string;
  exists(filePath: string): boolean;
}

export type ResolvedPdfEngine =
  | { kind: "electron"; binary: string; appEntry?: string; source: string }
  | { kind: "chromium"; binary: string; source: string };

export function defaultPdfEngineEnvironment(): PdfEngineEnvironment {
  return {
    env: process.env,
    platform: process.platform,
    electronExecPath: process.versions.electron ? process.execPath : undefined,
    exists: (filePath) => {
      try {
        return fs.statSync(filePath).isFile();
      } catch {
        return false;
      }
    },
  };
}

/** A packaged Electron app keeps its code in resources/app.asar (or resources/app). */
export function isPackagedElectronApp(binary: string, exists: (filePath: string) => boolean): boolean {
  const directory = path.dirname(binary);
  const resourceRoots = [
    path.join(directory, "resources"),
    path.join(directory, "..", "Resources"), // macOS .app bundle
  ];
  return resourceRoots.some((root) =>
    exists(path.join(root, "app.asar")) || exists(path.join(root, "app", "package.json")));
}

const CHROMIUM_NAMES: Record<string, string[]> = {
  linux: [
    "google-chrome-stable", "google-chrome", "chromium", "chromium-browser",
    "microsoft-edge-stable", "microsoft-edge", "brave-browser", "brave",
  ],
  darwin: [],
  win32: [],
};

function chromiumInstallPaths(platform: NodeJS.Platform, env: EnvironmentVariables): string[] {
  if (platform === "darwin") {
    return [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
    ];
  }
  if (platform === "win32") {
    const roots = [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA].filter((root): root is string => Boolean(root));
    return roots.flatMap((root) => [
      path.win32.join(root, "Google", "Chrome", "Application", "chrome.exe"),
      path.win32.join(root, "Chromium", "Application", "chrome.exe"),
      path.win32.join(root, "Microsoft", "Edge", "Application", "msedge.exe"),
      path.win32.join(root, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
    ]);
  }
  return [
    "/usr/bin/google-chrome-stable", "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser",
    "/usr/bin/microsoft-edge-stable", "/usr/bin/brave-browser", "/snap/bin/chromium",
    "/var/lib/flatpak/exports/bin/org.chromium.Chromium",
  ];
}

function findOnPath(names: string[], env: EnvironmentVariables, platform: NodeJS.Platform, exists: (filePath: string) => boolean): string | undefined {
  const separator = platform === "win32" ? ";" : ":";
  const directories = (env.PATH || env.Path || "").split(separator).filter(Boolean);
  for (const name of names) {
    for (const directory of directories) {
      const candidate = path.join(directory, name);
      if (exists(candidate)) return candidate;
    }
  }
  return undefined;
}

export function findSystemChromium(environment: PdfEngineEnvironment): string | undefined {
  const { env, platform, exists } = environment;
  return findOnPath(CHROMIUM_NAMES[platform] ?? [], env, platform, exists)
    ?? chromiumInstallPaths(platform, env).find(exists);
}

function electronCandidate(binary: string, appEntry: string | undefined, source: string, environment: PdfEngineEnvironment): ResolvedPdfEngine | string {
  if (!environment.exists(binary)) return `${source}: ${binary} does not exist`;
  if (isPackagedElectronApp(binary, environment.exists)) return { kind: "electron", binary, source };
  if (appEntry && environment.exists(appEntry)) return { kind: "electron", binary, appEntry, source };
  return `${source}: ${binary} is a bare Electron and the Lyceum main entry (${appEntry ?? "unknown"}) is missing; run npm run build`;
}

/**
 * Resolves the engine without starting anything. Throws
 * {@link PdfRendererUnavailableError} listing every place it looked.
 */
export function resolvePdfEngine(request: PdfEngineRequest = {}, environment = defaultPdfEngineEnvironment()): ResolvedPdfEngine {
  const engine = request.engine ?? "auto";
  const tried: string[] = [];
  const consider = (candidate: ResolvedPdfEngine | string | undefined): ResolvedPdfEngine | undefined => {
    if (!candidate) return undefined;
    if (typeof candidate === "string") {
      tried.push(candidate);
      return undefined;
    }
    return candidate;
  };
  const { env } = environment;
  const explicitElectron = request.electronPath || env.LYCEUM_ELECTRON_PATH;
  const explicitChrome = request.chromePath || env.LYCEUM_CHROME_PATH || env.CHROME_PATH;

  const electronOptions = (): ResolvedPdfEngine | undefined =>
    consider(explicitElectron ? electronCandidate(explicitElectron, request.appEntry, "--electron-path/LYCEUM_ELECTRON_PATH", environment) : undefined)
    ?? consider(environment.electronExecPath ? electronCandidate(environment.electronExecPath, request.appEntry, "running Electron", environment) : undefined)
    ?? consider(request.devElectronBinary ? electronCandidate(request.devElectronBinary, request.appEntry, "development Electron", environment) : undefined);

  const chromiumOptions = (): ResolvedPdfEngine | undefined => {
    if (explicitChrome) {
      if (environment.exists(explicitChrome)) return { kind: "chromium", binary: explicitChrome, source: "--chrome-path/LYCEUM_CHROME_PATH" };
      tried.push(`--chrome-path/LYCEUM_CHROME_PATH: ${explicitChrome} does not exist`);
    }
    const found = findSystemChromium(environment);
    if (found) return { kind: "chromium", binary: found, source: "system Chrome/Chromium" };
    tried.push("system Chrome/Chromium/Edge/Brave: none found on PATH or in the usual install locations");
    return undefined;
  };

  let resolved: ResolvedPdfEngine | undefined;
  if (engine === "electron") resolved = electronOptions();
  else if (engine === "chromium") resolved = chromiumOptions();
  else {
    // An explicit Chrome path wins over an implicit Electron.
    resolved = consider(explicitElectron ? electronCandidate(explicitElectron, request.appEntry, "--electron-path/LYCEUM_ELECTRON_PATH", environment) : undefined)
      ?? (explicitChrome && environment.exists(explicitChrome) ? { kind: "chromium", binary: explicitChrome, source: "--chrome-path/LYCEUM_CHROME_PATH" } : undefined)
      ?? electronOptions()
      ?? chromiumOptions();
  }
  if (resolved) return resolved;
  throw new PdfRendererUnavailableError(
    [
      "No PDF engine available: PDF output is paginated by Chromium.",
      "Install Lyceum (the CLI then uses its bundled Electron) or Google Chrome/Chromium,",
      "or point to an executable with --chrome-path / LYCEUM_CHROME_PATH or --electron-path / LYCEUM_ELECTRON_PATH.",
      "Looked at:",
      ...[...new Set(tried)].map((entry) => `  - ${entry}`),
    ].join("\n"),
    tried,
  );
}

/** Starts nothing until the first print; the instance is created lazily. */
export async function createPdfRenderer(resolved: ResolvedPdfEngine, request: PdfEngineRequest = {}): Promise<HtmlToPdfRenderer> {
  if (resolved.kind === "electron") {
    const { ElectronSubprocessRenderer } = await import("./electronSubprocessRenderer");
    const extraSwitches = process.env.LYCEUM_ELECTRON_NO_SANDBOX === "1" ? ["--no-sandbox"] : [];
    return new ElectronSubprocessRenderer({ binary: resolved.binary, appEntry: resolved.appEntry, offline: request.offline, extraSwitches });
  }
  const { CdpChromiumRenderer } = await import("./cdpRenderer");
  return new CdpChromiumRenderer({ binary: resolved.binary, offline: request.offline });
}
