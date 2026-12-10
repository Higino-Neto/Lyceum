/**
 * HTML -> PDF through a headless Electron subprocess: the installed Lyceum
 * binary (or a development Electron plus the built main entry) started with
 * the print-host switch. Same Chromium as the desktop app, so the PDF matches
 * what the app produces byte for byte in layout.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  abortError,
  throwIfAborted,
  type EnvironmentVariables,
  type HtmlToPdfJob,
  type HtmlToPdfRenderer,
} from "./ports";
import {
  HEADLESS_ELECTRON_SWITCHES,
  PRINT_HOST_SWITCH,
  type PrintHostJob,
  type PrintHostResult,
} from "./printHostProtocol";

export interface ElectronSubprocessRendererOptions {
  /** Electron or packaged Lyceum executable. */
  binary: string;
  /** Main script for a bare Electron binary; omitted for a packaged app. */
  appEntry?: string;
  /** Kill the host after this long (default 10 minutes). */
  timeoutMs?: number;
  /** Block network requests from the page (default true). */
  offline?: boolean;
  /** Extra Chromium switches (e.g. --no-sandbox where user namespaces are off). */
  extraSwitches?: string[];
  env?: EnvironmentVariables;
}

export class ElectronSubprocessRenderer implements HtmlToPdfRenderer {
  readonly kind = "electron-subprocess" as const;
  readonly description: string;

  constructor(private readonly options: ElectronSubprocessRendererOptions) {
    this.description = options.appEntry
      ? `Electron at ${options.binary} (entry ${options.appEntry})`
      : `Lyceum at ${options.binary}`;
  }

  /** Command line used to start the host, exposed for tests and diagnostics. */
  commandFor(jobPath: string): { command: string; args: string[] } {
    return {
      command: this.options.binary,
      args: [
        ...HEADLESS_ELECTRON_SWITCHES,
        ...(this.options.extraSwitches ?? []),
        ...(this.options.appEntry ? [this.options.appEntry] : []),
        `${PRINT_HOST_SWITCH}=${jobPath}`,
      ],
    };
  }

  async printHtml(job: HtmlToPdfJob): Promise<Uint8Array[]> {
    throwIfAborted(job.signal);
    const workspace = await fs.promises.mkdtemp(path.join(os.tmpdir(), "lyceum-print-job-"));
    try {
      const outputs = job.prints.map((_, index) => path.join(workspace, `print-${index}.pdf`));
      const hostJob: PrintHostJob = {
        version: 1,
        htmlPath: path.resolve(job.htmlPath),
        prints: job.prints,
        outputs,
        resultPath: path.join(workspace, "result.json"),
        offline: this.options.offline !== false,
      };
      const jobPath = path.join(workspace, "job.json");
      await fs.promises.writeFile(jobPath, JSON.stringify(hostJob));
      const { command, args } = this.commandFor(jobPath);
      const env = { ...(this.options.env ?? process.env) };
      // Running the CLI under Electron-as-Node must not make the host a Node process too.
      delete env.ELECTRON_RUN_AS_NODE;
      delete env.ELECTRON_NO_ATTACH_CONSOLE;

      const stderr: string[] = [];
      const exitCode = await new Promise<number | null>((resolve, reject) => {
        const child = spawn(command, args, { env: env as NodeJS.ProcessEnv, stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
        const timer = setTimeout(() => child.kill("SIGKILL"), this.options.timeoutMs ?? 10 * 60 * 1000);
        const onAbort = () => child.kill("SIGKILL");
        job.signal?.addEventListener("abort", onAbort, { once: true });
        child.stderr?.setEncoding("utf8");
        child.stderr?.on("data", (chunk: string) => {
          if (stderr.join("").length < 64 * 1024) stderr.push(chunk);
        });
        child.once("error", (error) => {
          clearTimeout(timer);
          job.signal?.removeEventListener("abort", onAbort);
          reject(error);
        });
        child.once("exit", (code) => {
          clearTimeout(timer);
          job.signal?.removeEventListener("abort", onAbort);
          resolve(code);
        });
      });
      throwIfAborted(job.signal);

      let result: PrintHostResult | null = null;
      try {
        result = JSON.parse(await fs.promises.readFile(hostJob.resultPath, "utf8")) as PrintHostResult;
      } catch {
        result = null;
      }
      if (exitCode !== 0 || !result || !result.ok) {
        const reason = result && result.ok === false ? result.error : relevantStderr(stderr.join(""));
        throw new Error(`The Electron print process failed (exit code ${exitCode ?? "?"})${reason ? `: ${reason}` : "."}`);
      }
      return Promise.all(outputs.map(async (output) => new Uint8Array(await fs.promises.readFile(output))));
    } catch (error) {
      if (job.signal?.aborted) throw abortError();
      throw error;
    } finally {
      await fs.promises.rm(workspace, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  async dispose(): Promise<void> {
    // One host process per job; nothing to release.
  }
}

/** Chromium logs a lot of noise on stderr; keep the lines that explain a failure. */
function relevantStderr(stderr: string): string {
  const lines = stderr
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^\[\d+:\d+\/\d+\.\d+:(?:WARNING|INFO|VERBOSE)/.test(line));
  return lines.slice(-6).join(" | ");
}
