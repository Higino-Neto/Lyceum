/** Executable entry: runs the CLI and exits with its code. */
import { EXIT } from "./framework/exitCodes";
import { main } from "./main";

main().then((code) => {
  process.exitCode = code;
  // Engine modules may leave idle handles (workers, timers); never hang on them.
  setTimeout(() => process.exit(code), 50).unref();
}, (error: unknown) => {
  process.stderr.write(`lyceum: ${error instanceof Error ? error.stack || error.message : String(error)}\n`);
  process.exit(EXIT.FAILURE);
});
