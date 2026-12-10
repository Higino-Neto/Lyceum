/**
 * The `lyceum` command line: every command is declared here once, and help,
 * completion and man pages are generated from these declarations. New
 * commands (db, polish, device, server...) are added to `commands`.
 */
import { EXIT_CODE_DOCS } from "./framework/exitCodes";
import type { OptionSpec, ProgramSpec } from "./framework/types";
import { completionCommand, manpageCommand } from "./commands/completion";
import { convertCommand } from "./commands/convert";
import { metaCommand } from "./commands/meta";
import { cliVersion } from "./runtime";

export const GLOBAL_OPTIONS: OptionSpec[] = [
  { name: "help", short: "h", type: "boolean", group: "Global options", description: "Show help for the command and exit." },
  { name: "version", short: "V", type: "boolean", group: "Global options", description: "Print the version and exit." },
  { name: "json", type: "boolean", group: "Global options", description: "Print a machine-readable JSON result on stdout (errors too)." },
  { name: "quiet", short: "q", type: "boolean", group: "Global options", description: "Print nothing but errors." },
];

export function createProgram(version = cliVersion()): ProgramSpec {
  return {
    name: "lyceum",
    version,
    summary: "Convert ebooks and edit their metadata from the command line.",
    description: [
      "lyceum is the command line of the Lyceum reading app. It converts between ebook and document formats with the same engine and defaults as the desktop app, and reads and writes the metadata embedded in book files.",
      "It runs on the Electron runtime shipped with the app (no separate Node.js needed) or on a system Node.js 20 or newer.",
    ].join("\n\n"),
    commands: [convertCommand, metaCommand, completionCommand, manpageCommand],
    globalOptions: GLOBAL_OPTIONS,
    exitCodes: EXIT_CODE_DOCS,
    environment: [
      { name: "LYCEUM_ELECTRON_PATH", description: "Lyceum or Electron executable used to print PDF output." },
      { name: "LYCEUM_CHROME_PATH, CHROME_PATH", description: "Chrome/Chromium executable used to print PDF output." },
      { name: "LYCEUM_ELECTRON_NO_SANDBOX", description: "Set to 1 to start the Electron print process with --no-sandbox (systems without user namespaces)." },
      { name: "LYCEUM_KFXLIB_PATH, LYCEUM_PYTHON", description: "Optional kfxlib checkout and Python interpreter for KFX output and KFX metadata edits." },
      { name: "LYCEUM_DEBUG", description: "Set to 1 to print stack traces of unexpected errors." },
      { name: "SOURCE_DATE_EPOCH", description: "Date stamped into generated man pages (reproducible builds)." },
    ],
  };
}
