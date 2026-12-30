import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/**
 * Installs a downloaded .rpm/.deb update without freezing the app.
 *
 * electron-updater installs Linux packages with `spawnSync("pkexec …")` on the
 * main process: the window stops responding while the password prompt and the
 * package manager run. And with dnf, a failing scriptlet of the *old* package
 * (electron-builder's default after-remove script up to 1.18.x) makes it exit
 * with 1 although the new version was installed, so the user saw an error
 * after a frozen minute and the update only "worked" on quit.
 *
 * Here the package manager runs asynchronously under pkexec, with its
 * arguments passed directly (no shell), and success is decided by the version
 * the package database reports afterwards, not by the exit code.
 */

export type LinuxPackageKind = "rpm" | "deb";

export type LinuxInstallErrorCode = "cancelled" | "not-authorized" | "no-pkexec" | "no-package-manager" | "failed";

export class LinuxInstallError extends Error {
  constructor(readonly code: LinuxInstallErrorCode, message: string, readonly manualCommand?: string) {
    super(message);
    this.name = "LinuxInstallError";
  }
}

const SEARCH_PATH = ["/usr/local/sbin", "/usr/local/bin", "/usr/sbin", "/usr/bin", "/sbin", "/bin"];

function findExecutable(name: string): string | null {
  const dirs = [...SEARCH_PATH, ...(process.env.PATH ?? "").split(path.delimiter).filter((dir) => path.isAbsolute(dir))];
  for (const dir of dirs) {
    const candidate = path.join(dir, name);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      // keep looking
    }
  }
  return null;
}

/** How this copy was installed (electron-builder writes resources/package-type). */
export function detectLinuxPackageKind(resourcesPath: string): LinuxPackageKind | null {
  if (process.platform !== "linux" || process.env.APPIMAGE) return null;
  try {
    const kind = fs.readFileSync(path.join(resourcesPath, "package-type"), "utf8").trim();
    return kind === "rpm" || kind === "deb" ? kind : null;
  } catch {
    return null;
  }
}

/** The package manager command for the downloaded file, first available wins. */
export function buildInstallCommand(
  kind: LinuxPackageKind,
  file: string,
  find: (name: string) => string | null = findExecutable,
  reinstall = false,
): string[] | null {
  // The same version, or an older one: only the low-level tools take those without a fuss.
  if (reinstall && kind === "rpm") {
    const rpm = find("rpm");
    return rpm ? [rpm, "-U", "-v", "--replacepkgs", "--replacefiles", "--oldpackage", file] : null;
  }
  const candidates: Array<[string, (bin: string) => string[]]> = kind === "rpm"
    ? [
        ["dnf", (bin) => [bin, "install", "-y", "--nogpgcheck", file]],
        ["zypper", (bin) => [bin, "--non-interactive", "--no-refresh", "install", "--allow-unsigned-rpm", "-f", file]],
        ["yum", (bin) => [bin, "install", "-y", "--nogpgcheck", file]],
        ["rpm", (bin) => [bin, "-Uvh", "--replacepkgs", "--replacefiles", file]],
      ]
    : [
        ["apt-get", (bin) => [bin, "install", "-y", "--allow-downgrades", file]],
        ["dpkg", (bin) => [bin, "-i", file]],
      ];
  for (const [name, build] of candidates) {
    const bin = find(name);
    if (bin) return build(bin);
  }
  return null;
}

function run(command: string, args: string[], onOutput?: (text: string) => void): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    const collect = (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      output = (output + text).slice(-8000);
      onOutput?.(text);
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, output }));
  });
}

/** Version of the installed `lyceum` package, or null when it cannot be read. */
export async function installedPackageVersion(kind: LinuxPackageKind, packageName = "lyceum"): Promise<string | null> {
  try {
    const { code, output } = kind === "rpm"
      ? await run(findExecutable("rpm") ?? "rpm", ["-q", "--qf", "%{VERSION}", packageName])
      : await run(findExecutable("dpkg-query") ?? "dpkg-query", ["-W", "-f=${Version}", packageName]);
    const version = output.trim().split(/\s+/)[0];
    return code === 0 && version ? version : null;
  } catch {
    return null;
  }
}

/** "1.19.0-1" and "1.19.0" both satisfy "1.19.0". */
export function versionSatisfies(installed: string | null, expected: string): boolean {
  if (!installed) return false;
  return installed === expected || installed.startsWith(`${expected}-`) || installed.startsWith(`${expected}~`);
}

export interface InstallLinuxPackageOptions {
  kind: LinuxPackageKind;
  file: string;
  expectedVersion: string;
  /** Called once pkexec has been launched (the password prompt is up). */
  onAuthorizing?: () => void;
  /** What the package manager writes, as it writes it. */
  onOutput?: (text: string) => void;
  /** Install even if this version, or a newer one, is there. */
  reinstall?: boolean;
}

/**
 * Runs the package manager under pkexec and resolves once the expected
 * version is installed. Rejects with a LinuxInstallError otherwise.
 */
export async function installLinuxPackage({ kind, file, expectedVersion, onAuthorizing, onOutput, reinstall }: InstallLinuxPackageOptions): Promise<void> {
  if (!fs.existsSync(file)) {
    throw new LinuxInstallError("failed", `Arquivo da atualização não encontrado: ${file}`);
  }
  const command = buildInstallCommand(kind, file, findExecutable, reinstall);
  if (!command) {
    throw new LinuxInstallError("no-package-manager", "Nenhum gerenciador de pacotes compatível foi encontrado.");
  }
  const manualCommand = `sudo ${path.basename(command[0])} ${command.slice(1).map((arg) => (/\s/.test(arg) ? `"${arg}"` : arg)).join(" ")}`;
  const pkexec = findExecutable("pkexec");
  if (!pkexec) {
    throw new LinuxInstallError("no-pkexec", "O pkexec não está disponível para pedir a senha de administrador.", manualCommand);
  }

  const running = run(pkexec, ["--disable-internal-agent", ...command], onOutput);
  onAuthorizing?.();
  const { code, output } = await running;

  // The package database is the source of truth: dnf exits with 1 when only
  // a scriptlet of the previous package failed, yet the update is installed.
  // A reinstall finds the expected version there from the start, so only the
  // exit code tells.
  if (reinstall ? code === 0 : versionSatisfies(await installedPackageVersion(kind), expectedVersion)) return;

  if (code === 126) {
    throw new LinuxInstallError("cancelled", "Instalação cancelada: a senha de administrador não foi confirmada.", manualCommand);
  }
  if (code === 127) {
    throw new LinuxInstallError(
      "not-authorized",
      "Sem autorização para instalar. Verifique se há um agente de autenticação (polkit) em execução.",
      manualCommand,
    );
  }
  const detail = output.trim().split("\n").slice(-3).join(" ").trim();
  throw new LinuxInstallError(
    "failed",
    `A instalação não foi concluída (código ${code ?? "?"})${detail ? `: ${detail}` : "."}`,
    manualCommand,
  );
}
