// @vitest-environment node
import { describe, expect, it } from "vitest";
import { renderCompletion } from "../../cli/framework/completion";
import { EXIT, EXIT_CODE_DOCS } from "../../cli/framework/exitCodes";
import { renderCommandHelp, renderProgramHelp, wrap } from "../../cli/framework/help";
import { renderAllManPages, roffEscape } from "../../cli/framework/manpage";
import { convertOptionValue, parseCommandArgs } from "../../cli/framework/parse";
import { runProgram } from "../../cli/framework/run";
import type { CommandSpec, OptionSpec } from "../../cli/framework/types";
import { createProgram, GLOBAL_OPTIONS } from "../../cli/program";
import { captureIO } from "./io";

const program = createProgram("9.9.9");

const sample: CommandSpec = {
  name: "sample",
  summary: "Sample command.",
  positionals: [
    { name: "input", description: "In.", required: true },
    { name: "output", description: "Out." },
  ],
  options: [
    { name: "title", short: "t", type: "string", description: "Title." },
    { name: "count", type: "integer", min: 1, max: 5, description: "Count." },
    { name: "ratio", type: "number", description: "Ratio." },
    { name: "mode", type: "enum", choices: ["a", "b"], description: "Mode." },
    { name: "toc", type: "boolean", negatable: true, aliases: ["index"], description: "TOC." },
    { name: "tag", type: "list", description: "Tag." },
  ],
  run: async () => EXIT.OK,
};

function parse(argv: string[]) {
  return parseCommandArgs(sample, GLOBAL_OPTIONS, argv);
}

describe("argument parser", () => {
  it("parses long, short, attached and negated options with positionals in any order", () => {
    const args = parse(["in.epub", "--title=Hello", "-t", "World", "--count", "3", "--no-toc", "out.pdf", "--ratio=1.5", "--mode", "b"]);
    expect(args.positionals).toEqual({ input: "in.epub", output: "out.pdf" });
    expect(args.options).toMatchObject({ title: "World", count: 3, toc: false, ratio: 1.5, mode: "b" });
  });

  it("accepts aliases, repeated list options and -- as end of options", () => {
    const args = parse(["--index", "--tag", "a", "--tag=b,c", "--", "-weird-name.epub"]);
    expect(args.options.toc).toBe(true);
    expect(args.options.tag).toEqual(["a", "b", "c"]);
    expect(args.positionals.input).toBe("-weird-name.epub");
  });

  it("rejects bad values with a usage error and suggests close option names", () => {
    expect(() => parse(["in", "--count", "9"])).toThrow(/between 1 and 5|at most 5|1 to 5/);
    expect(() => parse(["in", "--count", "2.5"])).toThrow(/whole number/);
    expect(() => parse(["in", "--mode", "c"])).toThrow(/a, b/);
    expect(() => parse(["in", "--titel", "x"])).toThrow(/--title/);
    expect(() => parse(["in", "--title"])).toThrow(/needs a value|requires a value|expects a value/);
    expect(() => parse([])).toThrow(/INPUT|input/);
    try {
      parse(["in", "--bogus"]);
    } catch (error) {
      expect((error as { exitCode: number }).exitCode).toBe(EXIT.USAGE);
    }
  });

  it("does not require positionals when --help is given", () => {
    expect(parse(["--help"]).options.help).toBe(true);
  });

  it("converts values by type", () => {
    const spec: OptionSpec = { name: "n", type: "number", description: "" };
    expect(convertOptionValue(spec, "2.25")).toBe(2.25);
    expect(() => convertOptionValue(spec, "abc")).toThrow();
  });
});

describe("help, completion and man pages", () => {
  it("documents every command, global option and exit code", () => {
    const help = renderProgramHelp(program);
    for (const command of program.commands) expect(help).toContain(command.name);
    for (const entry of EXIT_CODE_DOCS) expect(help).toContain(String(entry.code));
    const convertHelp = renderCommandHelp(program, program.commands.find((command) => command.name === "convert")!);
    expect(convertHelp).toContain("--pdf-page-size");
    expect(convertHelp).toContain("--series-index");
    expect(convertHelp).toContain("--pdf-engine");
  });

  it("wraps long text", () => {
    expect(wrap("word ".repeat(40).trim(), 30).every((line) => line.length <= 30)).toBe(true);
  });

  it("generates completion scripts that know commands and options", () => {
    for (const shell of ["bash", "zsh", "fish"] as const) {
      const script = renderCompletion(program, shell);
      expect(script).toContain("convert");
      expect(script).toContain("meta");
      expect(script).toContain("pdf-page-size");
    }
  });

  it("generates one man page per command plus lyceum.1", () => {
    const pages = renderAllManPages(program, "2026-01-01");
    expect(Object.keys(pages).sort()).toEqual(["lyceum-completion.1", "lyceum-convert.1", "lyceum-manpage.1", "lyceum-meta.1", "lyceum.1"]);
    expect(pages["lyceum.1"]).toMatch(/^\.TH LYCEUM 1/m);
    expect(pages["lyceum-convert.1"]).toContain("2026-01-01");
    expect(roffEscape("-x \\ .start")).not.toMatch(/^\./);
  });
});

describe("runProgram exit codes", () => {
  const signal = new AbortController().signal;

  it("prints the version and help", async () => {
    const io = captureIO();
    expect(await runProgram(program, ["--version"], io, signal)).toBe(EXIT.OK);
    expect(io.out()).toBe("lyceum 9.9.9\n");
    const helpIo = captureIO();
    expect(await runProgram(program, ["help", "meta"], helpIo, signal)).toBe(EXIT.OK);
    expect(helpIo.out()).toContain("Usage: lyceum meta");
  });

  it("returns 2 for no arguments, unknown commands and bad options", async () => {
    expect(await runProgram(program, [], captureIO(), signal)).toBe(EXIT.USAGE);
    expect(await runProgram(program, ["frobnicate"], captureIO(), signal)).toBe(EXIT.USAGE);
    expect(await runProgram(program, ["convert", "a.epub", "b.pdf", "--pdf-page-size", "B9"], captureIO(), signal)).toBe(EXIT.USAGE);
    expect(await runProgram(program, ["meta", "x.epub", "--rating", "7"], captureIO(), signal)).toBe(EXIT.USAGE);
  });

  it("returns 3 for missing input and 4 for unsupported formats, with a JSON envelope", async () => {
    const io = captureIO();
    expect(await runProgram(program, ["convert", "/nonexistent/book.epub", "out.pdf", "--json"], io, signal)).toBe(EXIT.INPUT);
    expect(JSON.parse(io.out())).toMatchObject({ ok: false, error: { exitCode: 3, code: "INPUT" } });
    expect(await runProgram(program, ["convert", "a.epub", "b.xyz"], captureIO(), signal)).toBe(EXIT.UNSUPPORTED);
  });

  it("returns 130 when interrupted", async () => {
    const controller = new AbortController();
    const interrupting: CommandSpec = {
      ...sample,
      name: "slow",
      positionals: [],
      run: async () => {
        controller.abort();
        throw new Error("aborted");
      },
    };
    const io = captureIO();
    expect(await runProgram({ ...program, commands: [interrupting] }, ["slow"], io, controller.signal)).toBe(EXIT.INTERRUPTED);
  });

  it("prints shell completion and man pages through commands", async () => {
    const io = captureIO();
    expect(await runProgram(program, ["completion", "bash"], io, signal)).toBe(EXIT.OK);
    expect(io.out()).toContain("complete");
    const man = captureIO({ env: { SOURCE_DATE_EPOCH: "86400" } });
    expect(await runProgram(program, ["manpage", "convert"], man, signal)).toBe(EXIT.OK);
    expect(man.out()).toContain(`.TH LYCEUM\\-CONVERT 1 "1970-01-02"`);
  });
});
