/**
 * Entry point of the `lyceum` command line (built to dist-cli/lyceum.js).
 * Runs on system Node.js >= 20 or on Electron with ELECTRON_RUN_AS_NODE=1.
 */
import { EXIT } from "./framework/exitCodes";
import { runProgram } from "./framework/run";
import type { CliIO } from "./framework/types";
import { createProgram } from "./program";

const MIN_NODE_MAJOR = 20;

export async function main(argv = process.argv.slice(2)): Promise<number> {
  const major = Number(process.versions.node.split(".")[0]);
  if (major < MIN_NODE_MAJOR) {
    process.stderr.write(`lyceum needs Node.js ${MIN_NODE_MAJOR} or newer (running ${process.versions.node}).\n`);
    return EXIT.DEPENDENCY;
  }
  const controller = new AbortController();
  let interrupted = 0;
  const onSignal = () => {
    interrupted += 1;
    controller.abort();
    // A second Ctrl+C exits right away.
    if (interrupted > 1) process.exit(EXIT.INTERRUPTED);
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  // Writing into a closed pipe (lyceum ... | head) is not an error.
  process.stdout.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code === "EPIPE") process.exit(EXIT.OK);
  });

  const io: CliIO = {
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
    stdoutIsTTY: Boolean(process.stdout.isTTY),
    stderrIsTTY: Boolean(process.stderr.isTTY),
    env: process.env,
    cwd: process.cwd(),
  };
  // Library code logs diagnostics through console.*; keep stdout clean for results.
  console.log = (...values: unknown[]) => {
    if (process.env.LYCEUM_DEBUG) process.stderr.write(`${values.map(String).join(" ")}\n`);
  };
  console.info = console.log;
  console.debug = console.log;
  console.warn = (...values: unknown[]) => {
    if (process.env.LYCEUM_DEBUG) process.stderr.write(`${values.map(String).join(" ")}\n`);
  };
  try {
    const code = await runProgram(createProgram(), argv, io, controller.signal);
    return controller.signal.aborted ? EXIT.INTERRUPTED : code;
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
  }
}
