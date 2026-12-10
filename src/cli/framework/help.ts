/** Plain-text help generated from the command definitions. */
import type { CommandSpec, OptionSpec, ProgramSpec } from "./types";

const WIDTH = 92;

export function wrap(text: string, width: number, indent = ""): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    if (!paragraph.trim()) {
      lines.push("");
      continue;
    }
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      if (line && (indent.length + line.length + 1 + word.length) > width) {
        lines.push(indent + line);
        line = word;
      } else {
        line = line ? `${line} ${word}` : word;
      }
    }
    if (line) lines.push(indent + line);
  }
  return lines;
}

export function optionSignature(spec: OptionSpec): string {
  const names = [
    ...(spec.short ? [`-${spec.short}`] : []),
    spec.type === "boolean" && spec.negatable ? `--[no-]${spec.name}` : `--${spec.name}`,
  ].join(", ");
  if (spec.type === "boolean") return names;
  const placeholder = spec.type === "enum" && spec.choices && spec.choices.length <= 6
    ? spec.choices.join("|")
    : spec.valueName ?? (spec.type === "number" || spec.type === "integer" ? "N" : spec.type === "list" ? "A,B" : "VALUE");
  return `${names} ${placeholder}`;
}

export function optionDescription(spec: OptionSpec): string {
  const extras: string[] = [];
  if (spec.type === "enum" && spec.choices && spec.choices.length > 6) extras.push(`Values: ${spec.choices.join(", ")}.`);
  if (spec.min !== undefined || spec.max !== undefined) {
    extras.push(`Range: ${spec.min ?? "-inf"} to ${spec.max ?? "inf"}.`);
  }
  if (spec.defaultText) extras.push(`Default: ${spec.defaultText}.`);
  if (spec.aliases?.length) extras.push(`Also: ${spec.aliases.map((alias) => `--${alias}`).join(", ")}.`);
  return [spec.description, ...extras].join(" ");
}

export function groupOptions(options: OptionSpec[]): Array<{ title: string; options: OptionSpec[] }> {
  const groups = new Map<string, OptionSpec[]>();
  for (const spec of options) {
    if (spec.hidden) continue;
    const title = spec.group ?? "Options";
    groups.set(title, [...(groups.get(title) ?? []), spec]);
  }
  return [...groups].map(([title, entries]) => ({ title, options: entries }));
}

function renderOptionTable(options: OptionSpec[]): string[] {
  const lines: string[] = [];
  for (const spec of options) {
    const signature = `  ${optionSignature(spec)}`;
    const description = optionDescription(spec);
    if (signature.length <= 30) {
      const body = wrap(description, WIDTH, " ".repeat(32));
      lines.push(signature.padEnd(32) + (body[0]?.trimStart() ?? ""), ...body.slice(1));
    } else {
      lines.push(signature, ...wrap(description, WIDTH, " ".repeat(32)));
    }
  }
  return lines;
}

export function commandUsage(program: ProgramSpec, command: CommandSpec): string {
  const positionals = command.positionals.map((spec) => {
    const label = `${spec.name.toUpperCase()}${spec.variadic ? "..." : ""}`;
    return spec.required ? label : `[${label}]`;
  });
  return [program.name, command.name, "[OPTIONS]", ...positionals].join(" ");
}

export function renderCommandHelp(program: ProgramSpec, command: CommandSpec): string {
  const lines: string[] = [`Usage: ${commandUsage(program, command)}`, "", ...wrap(command.summary, WIDTH)];
  if (command.description) lines.push("", ...wrap(command.description, WIDTH));
  if (command.positionals.length) {
    lines.push("", "Arguments:");
    for (const spec of command.positionals) {
      const label = `  ${spec.name.toUpperCase()}`;
      const body = wrap(spec.description + (spec.choices ? ` (${spec.choices.join(", ")})` : ""), WIDTH, " ".repeat(32));
      lines.push(label.padEnd(32) + (body[0]?.trimStart() ?? ""), ...body.slice(1));
    }
  }
  for (const group of groupOptions([...command.options, ...program.globalOptions])) {
    lines.push("", `${group.title}:`, ...renderOptionTable(group.options));
  }
  for (const section of command.sections ?? []) {
    lines.push("", `${section.title}:`, ...wrap(section.body, WIDTH, "  "));
  }
  if (command.examples?.length) {
    lines.push("", "Examples:");
    for (const example of command.examples) {
      lines.push(`  ${example.command}`, ...wrap(example.description, WIDTH, "      "));
    }
  }
  return `${lines.join("\n")}\n`;
}

export function renderProgramHelp(program: ProgramSpec): string {
  const visible = program.commands.filter((command) => !command.hidden);
  const width = Math.max(...visible.map((command) => command.name.length)) + 4;
  const lines = [
    `Usage: ${program.name} COMMAND [OPTIONS] [ARGS]`,
    "",
    ...wrap(program.summary, WIDTH),
    "",
    "Commands:",
    ...visible.map((command) => `  ${command.name.padEnd(width)}${command.summary}`),
    "",
    "Global options:",
    ...renderOptionTable(program.globalOptions),
    "",
    `Run "${program.name} COMMAND --help" for the options of a command.`,
    "",
    "Exit codes:",
    ...program.exitCodes.map((entry) => `  ${String(entry.code).padEnd(5)}${entry.description}`),
  ];
  return `${lines.join("\n")}\n`;
}
