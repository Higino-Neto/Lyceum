/** `lyceum completion bash|zsh|fish` and `lyceum manpage [COMMAND]`. */
import type { EnvironmentVariables } from "../../lib/lyceum/render/ports";
import fs from "node:fs";
import path from "node:path";
import { COMPLETION_SHELLS, renderCompletion, type CompletionShell } from "../framework/completion";
import { CliError, EXIT, UsageError } from "../framework/exitCodes";
import { renderAllManPages, renderCommandManPage, renderProgramManPage } from "../framework/manpage";
import type { CommandSpec } from "../framework/types";

export const completionCommand: CommandSpec = {
  name: "completion",
  summary: "Print a shell completion script.",
  description: "Load it in the current shell or install it for every session, e.g. bash: lyceum completion bash > ~/.local/share/bash-completion/completions/lyceum; zsh: lyceum completion zsh > \"${fpath[1]}/_lyceum\"; fish: lyceum completion fish > ~/.config/fish/completions/lyceum.fish.",
  positionals: [{ name: "shell", description: "Target shell.", required: true, choices: COMPLETION_SHELLS }],
  options: [],
  examples: [{ command: "source <(lyceum completion bash)", description: "Enable completion in the current bash session." }],
  async run(context, args) {
    context.io.stdout(renderCompletion(context.program, args.positionals.shell as CompletionShell));
    return EXIT.OK;
  },
};

/** SOURCE_DATE_EPOCH keeps generated pages reproducible in package builds. */
export function manPageDate(env: EnvironmentVariables): string {
  const epoch = Number(env.SOURCE_DATE_EPOCH);
  const date = Number.isFinite(epoch) && epoch > 0 ? new Date(epoch * 1000) : new Date();
  return date.toISOString().slice(0, 10);
}

export const manpageCommand: CommandSpec = {
  name: "manpage",
  summary: "Print the man page of the program or of a command (roff).",
  description: "Without COMMAND prints lyceum(1). With --output-dir writes lyceum.1 and one lyceum-COMMAND.1 per command into the directory (used when packaging).",
  positionals: [{ name: "command", description: "Command whose page to print." }],
  options: [{ name: "output-dir", type: "string", valueName: "DIR", complete: "directory", description: "Write every page into DIR instead of printing one." }],
  async run(context, args) {
    const { program, io } = context;
    const date = manPageDate(io.env);
    const outputDir = args.options["output-dir"];
    if (typeof outputDir === "string") {
      const pages = renderAllManPages(program, date);
      try {
        fs.mkdirSync(outputDir, { recursive: true });
        for (const [name, source] of Object.entries(pages)) fs.writeFileSync(path.join(outputDir, name), source);
      } catch (error) {
        throw new CliError(`Cannot write man pages: ${(error as Error).message}`, EXIT.OUTPUT);
      }
      if (args.options.json === true) io.stdout(`${JSON.stringify({ ok: true, command: "manpage", files: Object.keys(pages).map((name) => path.join(outputDir, name)) }, null, 2)}\n`);
      return EXIT.OK;
    }
    const name = args.positionals.command as string | undefined;
    if (!name) {
      io.stdout(renderProgramManPage(program, date));
      return EXIT.OK;
    }
    const command = program.commands.find((entry) => entry.name === name && !entry.hidden);
    if (!command) throw new UsageError(`Unknown command "${name}".`);
    io.stdout(renderCommandManPage(program, command, date));
    return EXIT.OK;
  },
};
