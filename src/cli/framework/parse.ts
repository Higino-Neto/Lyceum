/**
 * GNU-style argument parser driven by {@link CommandSpec}:
 * `--name value`, `--name=value`, `-x value`, `-x=value`, grouped boolean short
 * flags (`-qv`), `--no-name` for negatable booleans, repeated or
 * comma-separated lists, and `--` to end option parsing.
 */
import { UsageError } from "./exitCodes";
import type { CommandSpec, OptionSpec, OptionValue, ParsedArgs } from "./types";

function optionLabel(spec: OptionSpec) {
  return `--${spec.name}`;
}

export function convertOptionValue(spec: OptionSpec, raw: string, previous?: OptionValue): OptionValue {
  switch (spec.type) {
    case "boolean": {
      const normalized = raw.trim().toLowerCase();
      if (["1", "true", "yes", "on"].includes(normalized)) return true;
      if (["0", "false", "no", "off"].includes(normalized)) return false;
      throw new UsageError(`${optionLabel(spec)} expects yes/no, got "${raw}".`);
    }
    case "number":
    case "integer": {
      const value = Number(raw.trim());
      if (raw.trim() === "" || !Number.isFinite(value)) throw new UsageError(`${optionLabel(spec)} expects a number, got "${raw}".`);
      if (spec.type === "integer" && !Number.isInteger(value)) throw new UsageError(`${optionLabel(spec)} expects a whole number, got "${raw}".`);
      if (spec.min !== undefined && value < spec.min) throw new UsageError(`${optionLabel(spec)} must be at least ${spec.min}.`);
      if (spec.max !== undefined && value > spec.max) throw new UsageError(`${optionLabel(spec)} must be at most ${spec.max}.`);
      return value;
    }
    case "enum": {
      const choices = spec.choices ?? [];
      const match = choices.find((choice) => choice === raw) ?? choices.find((choice) => choice.toLowerCase() === raw.toLowerCase());
      if (!match) throw new UsageError(`${optionLabel(spec)} must be one of: ${choices.join(", ")} (got "${raw}").`);
      return match;
    }
    case "list": {
      const items = raw.split(",").map((item) => item.trim()).filter(Boolean);
      const before = Array.isArray(previous) ? previous : [];
      return [...before, ...items];
    }
    default:
      return raw;
  }
}

interface OptionIndex {
  long: Map<string, OptionSpec>;
  short: Map<string, OptionSpec>;
}

function indexOptions(options: OptionSpec[]): OptionIndex {
  const long = new Map<string, OptionSpec>();
  const short = new Map<string, OptionSpec>();
  for (const spec of options) {
    for (const name of [spec.name, ...(spec.aliases ?? [])]) {
      if (long.has(name)) throw new Error(`Duplicate option --${name}`);
      long.set(name, spec);
    }
    if (spec.short) {
      if (short.has(spec.short)) throw new Error(`Duplicate option -${spec.short}`);
      short.set(spec.short, spec);
    }
  }
  return { long, short };
}

/** Closest known option names, for "did you mean" hints. */
function suggest(name: string, candidates: Iterable<string>): string[] {
  const distance = (a: string, b: string) => {
    const row = Array.from({ length: b.length + 1 }, (_, index) => index);
    for (let i = 1; i <= a.length; i += 1) {
      let previous = row[0]!;
      row[0] = i;
      for (let j = 1; j <= b.length; j += 1) {
        const current = row[j]!;
        row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
        previous = current;
      }
    }
    return row[b.length]!;
  };
  return [...candidates]
    .map((candidate) => ({ candidate, score: distance(name, candidate) }))
    .filter(({ candidate, score }) => score <= Math.max(2, Math.floor(name.length / 3)) || candidate.startsWith(name))
    .sort((a, b) => a.score - b.score)
    .slice(0, 3)
    .map(({ candidate }) => candidate);
}

export function parseCommandArgs(command: CommandSpec, globalOptions: OptionSpec[], argv: string[]): ParsedArgs {
  const index = indexOptions([...globalOptions, ...command.options]);
  const options: Record<string, OptionValue> = {};
  const positionalValues: string[] = [];

  const assign = (spec: OptionSpec, raw: string | undefined, negated = false) => {
    if (spec.type === "boolean") {
      options[spec.name] = negated ? false : raw === undefined ? true : convertOptionValue(spec, raw);
      return;
    }
    if (raw === undefined) throw new UsageError(`${optionLabel(spec)} needs a value${spec.valueName ? ` (${spec.valueName})` : ""}.`);
    options[spec.name] = convertOptionValue(spec, raw, options[spec.name]);
  };

  for (let position = 0; position < argv.length; position += 1) {
    const arg = argv[position]!;
    if (arg === "--") {
      positionalValues.push(...argv.slice(position + 1));
      break;
    }
    if (arg.startsWith("--")) {
      const equals = arg.indexOf("=");
      const name = arg.slice(2, equals >= 0 ? equals : undefined);
      const inline = equals >= 0 ? arg.slice(equals + 1) : undefined;
      let spec = index.long.get(name);
      let negated = false;
      if (!spec && name.startsWith("no-")) {
        const positive = index.long.get(name.slice(3));
        if (positive?.type === "boolean" && positive.negatable) {
          spec = positive;
          negated = true;
        }
      }
      if (!spec) {
        const hints = suggest(name, index.long.keys());
        throw new UsageError(`Unknown option --${name} for "${command.name}".${hints.length ? ` Did you mean ${hints.map((hint) => `--${hint}`).join(", ")}?` : ""}`);
      }
      if (negated && inline !== undefined) throw new UsageError(`--${name} does not take a value.`);
      if (spec.type === "boolean" || inline !== undefined) assign(spec, inline, negated);
      else {
        const next = argv[position + 1];
        if (next === undefined) throw new UsageError(`--${name} needs a value${spec.valueName ? ` (${spec.valueName})` : ""}.`);
        position += 1;
        assign(spec, next);
      }
      continue;
    }
    if (arg.startsWith("-") && arg.length > 1 && !/^-\d/.test(arg)) {
      const body = arg.slice(1);
      const equals = body.indexOf("=");
      const letters = equals >= 0 ? body.slice(0, equals) : body;
      for (let letterIndex = 0; letterIndex < letters.length; letterIndex += 1) {
        const letter = letters[letterIndex]!;
        const spec = index.short.get(letter);
        if (!spec) throw new UsageError(`Unknown option -${letter} for "${command.name}".`);
        if (spec.type === "boolean") {
          assign(spec, undefined);
          continue;
        }
        // A value-taking short option consumes the rest of the token or the next argument.
        const rest = equals >= 0 && letterIndex === letters.length - 1 ? body.slice(equals + 1) : letters.slice(letterIndex + 1);
        if (rest) assign(spec, rest);
        else {
          const next = argv[position + 1];
          if (next === undefined) throw new UsageError(`-${letter} needs a value${spec.valueName ? ` (${spec.valueName})` : ""}.`);
          position += 1;
          assign(spec, next);
        }
        break;
      }
      continue;
    }
    positionalValues.push(arg);
  }

  return { options, positionals: assignPositionals(command, positionalValues, options) };
}

function assignPositionals(command: CommandSpec, values: string[], options: Record<string, OptionValue>) {
  const result: ParsedArgs["positionals"] = {};
  let cursor = 0;
  for (const spec of command.positionals) {
    if (spec.variadic) {
      result[spec.name] = values.slice(cursor);
      cursor = values.length;
      continue;
    }
    const value = values[cursor];
    if (value !== undefined) {
      if (spec.choices && !spec.choices.includes(value)) {
        throw new UsageError(`${spec.name.toUpperCase()} must be one of: ${spec.choices.join(", ")} (got "${value}").`);
      }
      result[spec.name] = value;
      cursor += 1;
    }
  }
  if (cursor < values.length) {
    throw new UsageError(`Unexpected argument "${values[cursor]}" for "${command.name}".`);
  }
  // Help/version requests never fail on missing positionals.
  if (!options.help && !options.version) {
    for (const spec of command.positionals) {
      const value = result[spec.name];
      const missing = value === undefined || (Array.isArray(value) && value.length === 0);
      if (spec.required && missing) throw new UsageError(`Missing ${spec.name.toUpperCase()} for "${command.name}". See "lyceum ${command.name} --help".`);
    }
  }
  return result;
}
