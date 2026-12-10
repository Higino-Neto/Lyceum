/** roff man pages generated from the command definitions: lyceum(1) and lyceum-COMMAND(1). */
import { optionDescription, optionSignature, groupOptions, commandUsage } from "./help";
import type { CommandSpec, ProgramSpec } from "./types";

/** Escapes text for roff: backslashes, leading dots/quotes, hyphens in options. */
export function roffEscape(text: string): string {
  return text
    .replace(/\\/g, "\\e")
    .replace(/-/g, "\\-")
    .split("\n")
    .map((line) => (/^[.']/.test(line) ? `\\&${line}` : line))
    .join("\n");
}

function paragraphs(text: string): string[] {
  return text.split(/\n\s*\n/).map((paragraph) => paragraph.replace(/\s+/g, " ").trim()).filter(Boolean);
}

function header(name: string, date: string, version: string, title: string) {
  return `.TH ${name.toUpperCase().replace(/-/g, "\\-")} 1 "${date}" "Lyceum ${version}" "${title}"`;
}

function commonSections(program: ProgramSpec): string[] {
  return [
    ".SH EXIT STATUS",
    ...program.exitCodes.flatMap((entry) => [".TP", `.B ${entry.code}`, roffEscape(entry.description)]),
    ".SH ENVIRONMENT",
    ...program.environment.flatMap((entry) => [".TP", `.B ${roffEscape(entry.name)}`, roffEscape(entry.description)]),
  ];
}

export function renderCommandManPage(program: ProgramSpec, command: CommandSpec, date: string): string {
  const name = `${program.name}-${command.name}`;
  const lines = [
    header(name, date, program.version, "Lyceum Manual"),
    ".SH NAME",
    `${roffEscape(name)} \\- ${roffEscape(command.summary)}`,
    ".SH SYNOPSIS",
    `.B ${roffEscape(commandUsage(program, command))}`,
    ".SH DESCRIPTION",
    ...paragraphs([command.summary, command.description ?? ""].join("\n\n")).flatMap((paragraph) => [".PP", roffEscape(paragraph)]),
  ];
  if (command.positionals.length) {
    lines.push(".SH ARGUMENTS");
    for (const positional of command.positionals) {
      lines.push(".TP", `.I ${positional.name.toUpperCase()}`, roffEscape(positional.description + (positional.choices ? ` (${positional.choices.join(", ")})` : "")));
    }
  }
  for (const group of groupOptions([...command.options, ...program.globalOptions])) {
    lines.push(`.SH ${roffEscape(group.title.toUpperCase())}`);
    for (const option of group.options) {
      lines.push(".TP", `.B ${roffEscape(optionSignature(option))}`, roffEscape(optionDescription(option)));
    }
  }
  for (const section of command.sections ?? []) {
    lines.push(`.SH ${roffEscape(section.title.toUpperCase())}`, ...paragraphs(section.body).flatMap((paragraph) => [".PP", roffEscape(paragraph)]));
  }
  if (command.examples?.length) {
    lines.push(".SH EXAMPLES");
    for (const example of command.examples) {
      lines.push(".PP", roffEscape(example.description), ".PP", ".RS 4", `.B ${roffEscape(example.command)}`, ".RE");
    }
  }
  lines.push(...commonSections(program), ".SH SEE ALSO", `.BR ${program.name} (1)`);
  return `${lines.join("\n")}\n`;
}

export function renderProgramManPage(program: ProgramSpec, date: string): string {
  const visible = program.commands.filter((command) => !command.hidden);
  const lines = [
    header(program.name, date, program.version, "Lyceum Manual"),
    ".SH NAME",
    `${program.name} \\- ${roffEscape(program.summary)}`,
    ".SH SYNOPSIS",
    `.B ${program.name}`,
    ".I COMMAND",
    "[\\fIOPTIONS\\fR] [\\fIARGS\\fR]",
    ".SH DESCRIPTION",
    ...paragraphs(program.description).flatMap((paragraph) => [".PP", roffEscape(paragraph)]),
    ".SH COMMANDS",
    ...visible.flatMap((command) => [".TP", `.BR ${program.name}\\-${command.name.replace(/-/g, "\\-")} (1)`, roffEscape(command.summary)]),
    ".SH GLOBAL OPTIONS",
    ...program.globalOptions.flatMap((option) => [".TP", `.B ${roffEscape(optionSignature(option))}`, roffEscape(optionDescription(option))]),
    ...commonSections(program),
    ".SH SEE ALSO",
    visible.map((command) => `.BR ${program.name}\\-${command.name.replace(/-/g, "\\-")} (1)`).join(",\n"),
  ];
  return `${lines.join("\n")}\n`;
}

/** Every man page of the program: file name -> roff source. */
export function renderAllManPages(program: ProgramSpec, date: string): Record<string, string> {
  const pages: Record<string, string> = { [`${program.name}.1`]: renderProgramManPage(program, date) };
  for (const command of program.commands.filter((entry) => !entry.hidden)) {
    pages[`${program.name}-${command.name}.1`] = renderCommandManPage(program, command, date);
  }
  return pages;
}
