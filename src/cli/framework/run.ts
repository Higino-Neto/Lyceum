/** Dispatches argv to a command, with uniform help, version, errors and exit codes. */
import { CliError, EXIT, EXIT_CODE_DOCS, UsageError } from "./exitCodes";
import { renderCommandHelp, renderProgramHelp } from "./help";
import { parseCommandArgs } from "./parse";
import type { CliIO, CommandSpec, ProgramSpec } from "./types";

export function exitCodeName(code: number): string {
  return EXIT_CODE_DOCS.find((entry) => entry.code === code)?.name ?? "FAILURE";
}

/** JSON envelope for failures when the command was asked for `--json`. */
export function jsonError(code: number, message: string, details?: Record<string, unknown>) {
  return { ok: false, error: { exitCode: code, code: exitCodeName(code), message, ...(details ? { details } : {}) } };
}

function findCommand(program: ProgramSpec, name: string): CommandSpec | undefined {
  return program.commands.find((command) => command.name === name);
}

function wantsJson(argv: string[]) {
  return argv.includes("--json");
}

export async function runProgram(program: ProgramSpec, argv: string[], io: CliIO, signal: AbortSignal): Promise<number> {
  const [first, ...rest] = argv;
  if (first === undefined) {
    io.stderr(renderProgramHelp(program));
    return EXIT.USAGE;
  }
  if (first === "--help" || first === "-h") {
    io.stdout(renderProgramHelp(program));
    return EXIT.OK;
  }
  if (first === "--version" || first === "-V") {
    io.stdout(`${program.name} ${program.version}\n`);
    return EXIT.OK;
  }
  if (first === "help") {
    const target = rest[0] ? findCommand(program, rest[0]) : undefined;
    if (rest[0] && !target) {
      io.stderr(`${program.name}: unknown command "${rest[0]}". Run "${program.name} --help".\n`);
      return EXIT.USAGE;
    }
    io.stdout(target ? renderCommandHelp(program, target) : renderProgramHelp(program));
    return EXIT.OK;
  }

  const command = findCommand(program, first);
  if (!command) {
    const message = first.startsWith("-")
      ? `unknown global option "${first}"`
      : `unknown command "${first}"`;
    io.stderr(`${program.name}: ${message}. Run "${program.name} --help".\n`);
    return EXIT.USAGE;
  }

  const json = wantsJson(rest);
  try {
    const args = parseCommandArgs(command, program.globalOptions, rest);
    if (args.options.help) {
      io.stdout(renderCommandHelp(program, command));
      return EXIT.OK;
    }
    if (args.options.version) {
      io.stdout(`${program.name} ${program.version}\n`);
      return EXIT.OK;
    }
    return await command.run({ io, program, command, signal }, args);
  } catch (error) {
    if (signal.aborted) {
      if (json) io.stdout(`${JSON.stringify(jsonError(EXIT.INTERRUPTED, "Interrupted."))}\n`);
      else io.stderr(`${program.name}: interrupted\n`);
      return EXIT.INTERRUPTED;
    }
    const code = error instanceof CliError ? error.exitCode : EXIT.FAILURE;
    const message = error instanceof Error ? error.message : String(error);
    if (json) {
      io.stdout(`${JSON.stringify(jsonError(code, message, error instanceof CliError ? error.details : undefined), null, 2)}\n`);
    } else {
      io.stderr(`${program.name} ${command.name}: ${message}\n`);
      if (error instanceof UsageError) io.stderr(`Run "${program.name} ${command.name} --help" for usage.\n`);
      else if (!(error instanceof CliError) && io.env.LYCEUM_DEBUG && error instanceof Error && error.stack) io.stderr(`${error.stack}\n`);
    }
    return code;
  }
}
