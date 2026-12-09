/** Stable exit codes of the `lyceum` command line (documented in docs/cli.md and the man pages). */
export const EXIT = {
  OK: 0,
  /** The operation ran and failed (conversion error, corrupt file...). */
  FAILURE: 1,
  /** Bad command line: unknown option, missing argument, invalid value. */
  USAGE: 2,
  /** An input file is missing or unreadable. */
  INPUT: 3,
  /** The format or operation is not supported (e.g. writing metadata to a read-only format). */
  UNSUPPORTED: 4,
  /** A required external component is missing (PDF engine, Kindle Previewer...). */
  DEPENDENCY: 5,
  /** The output could not be written. */
  OUTPUT: 6,
  /** Interrupted by a signal (SIGINT/SIGTERM). */
  INTERRUPTED: 130,
} as const;

export type ExitCode = (typeof EXIT)[keyof typeof EXIT];

export const EXIT_CODE_DOCS: Array<{ code: number; name: string; description: string }> = [
  { code: EXIT.OK, name: "OK", description: "Success." },
  { code: EXIT.FAILURE, name: "FAILURE", description: "The operation failed (conversion error, corrupt or unparseable file)." },
  { code: EXIT.USAGE, name: "USAGE", description: "Invalid command line: unknown command or option, missing argument, invalid value." },
  { code: EXIT.INPUT, name: "INPUT", description: "An input file does not exist or cannot be read." },
  { code: EXIT.UNSUPPORTED, name: "UNSUPPORTED", description: "Format or operation not supported, e.g. writing metadata to a read-only format." },
  { code: EXIT.DEPENDENCY, name: "DEPENDENCY", description: "A required external component is missing, e.g. no Chromium engine for PDF output." },
  { code: EXIT.OUTPUT, name: "OUTPUT", description: "The output file or directory cannot be written." },
  { code: EXIT.INTERRUPTED, name: "INTERRUPTED", description: "Interrupted by SIGINT or SIGTERM." },
];

/** An error that maps to a specific exit code. */
export class CliError extends Error {
  constructor(message: string, readonly exitCode: number = EXIT.FAILURE, readonly details?: Record<string, unknown>) {
    super(message);
    this.name = "CliError";
  }
}

export class UsageError extends CliError {
  constructor(message: string) {
    super(message, EXIT.USAGE);
    this.name = "UsageError";
  }
}
