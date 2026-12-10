/**
 * Declarative command model for the `lyceum` command line. Parsing, help,
 * shell completion and man pages are all generated from these definitions,
 * so a new subcommand only declares its options once.
 */
import type { EnvironmentVariables } from "../../lib/lyceum/render/ports";

export type OptionType = "boolean" | "string" | "number" | "integer" | "enum" | "list";

/** Hint for shell completion of an option value or positional argument. */
export type CompletionHint = "file" | "directory" | "image" | "book" | "opf" | "none";

export interface OptionSpec {
  /** Long name without dashes, kebab-case (`series-index`). */
  name: string;
  /** Single-letter alias without the dash. */
  short?: string;
  type: OptionType;
  description: string;
  /** Allowed values for `enum` (and suggested values for `list`). */
  choices?: readonly string[];
  /** Placeholder shown in help (`PATH`, `N`). */
  valueName?: string;
  /** Help section title; options without a group go to "Options". */
  group?: string;
  /** Boolean options also accept `--no-<name>` (sets false). */
  negatable?: boolean;
  /** Text describing the default, shown in help. */
  defaultText?: string;
  min?: number;
  max?: number;
  complete?: CompletionHint;
  /** Other long names accepted for the same option. */
  aliases?: string[];
  hidden?: boolean;
}

export interface PositionalSpec {
  name: string;
  description: string;
  required?: boolean;
  /** Takes every remaining argument. Only the last positional may be variadic. */
  variadic?: boolean;
  complete?: CompletionHint;
  /** Fixed values (for completion and validation), e.g. shell names. */
  choices?: readonly string[];
}

export interface CommandExample {
  command: string;
  description: string;
}

export type OptionValue = string | number | boolean | string[];

export interface ParsedArgs {
  /** Values keyed by long option name. Only options given on the command line are present. */
  options: Record<string, OptionValue>;
  /** Positional values keyed by positional name (variadic: string[]). */
  positionals: Record<string, string | string[] | undefined>;
}

export interface CliIO {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  stdoutIsTTY: boolean;
  stderrIsTTY: boolean;
  env: EnvironmentVariables;
  cwd: string;
}

export interface CommandContext {
  io: CliIO;
  program: ProgramSpec;
  command: CommandSpec;
  signal: AbortSignal;
}

export interface CommandSpec {
  name: string;
  summary: string;
  /** Longer help text; paragraphs separated by blank lines. */
  description?: string;
  positionals: PositionalSpec[];
  options: OptionSpec[];
  examples?: CommandExample[];
  /** Extra man/help sections (title -> paragraphs). */
  sections?: Array<{ title: string; body: string }>;
  hidden?: boolean;
  run(context: CommandContext, args: ParsedArgs): Promise<number>;
}

export interface ProgramSpec {
  name: string;
  version: string;
  summary: string;
  description: string;
  commands: CommandSpec[];
  /** Options valid for every command (help, version...). */
  globalOptions: OptionSpec[];
  exitCodes: Array<{ code: number; name: string; description: string }>;
  environment: Array<{ name: string; description: string }>;
}
