/**
 * Contract between the command line and the headless Electron print host.
 * The CLI writes a job file, starts the Lyceum (or plain Electron) binary with
 * `--lyceum-print-host=<job file>` and reads the result file when it exits.
 */
import type { PdfPrintSettings } from "./ports";

export const PRINT_HOST_SWITCH = "--lyceum-print-host";

/** Chromium switches that let Electron start without any display server. */
export const HEADLESS_ELECTRON_SWITCHES = ["--ozone-platform=headless", "--disable-gpu"] as const;

export interface PrintHostJob {
  version: 1;
  htmlPath: string;
  prints: PdfPrintSettings[];
  /** One output path per print, same order. */
  outputs: string[];
  resultPath: string;
  /** Block http(s)/ws requests: book content is rendered offline. */
  offline: boolean;
}

export type PrintHostResult =
  | { ok: true; electron: string; chrome: string }
  | { ok: false; error: string };

/** Returns the job file passed with {@link PRINT_HOST_SWITCH}, if any. */
export function findPrintHostJob(argv: readonly string[]): string | null {
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg.startsWith(`${PRINT_HOST_SWITCH}=`)) return arg.slice(PRINT_HOST_SWITCH.length + 1) || null;
    if (arg === PRINT_HOST_SWITCH) return argv[index + 1] ?? null;
  }
  return null;
}
