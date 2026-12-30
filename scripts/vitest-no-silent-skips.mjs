/**
 * Vitest reporter for CI: a suite that skips itself because a file it needs is
 * missing (an engine, a dictionary) must not look like one that passed.
 *
 * The files below need private or very large inputs, so they may skip.
 */
import path from "node:path";

export const MAY_SKIP = new Set([
  "src/test/dictionaryPacks/realPacks.test.ts", // Needs the built dictionary packs.
  "src/test/languageLearning/browserPrepare.real.local.test.ts", // Needs a real book.
  // Its engine is a shell script there; the file says so itself.
  ...(process.platform === "win32" ? ["src/test/pageReader.test.ts"] : []),
]);

/** [{ file, name }] of the skipped tests that nobody accounted for. */
export function silentSkips(tests, maySkip = MAY_SKIP) {
  return tests.filter(({ file, state }) => state === "skipped" && !maySkip.has(file));
}

export default class NoSilentSkips {
  onTestRunEnd(modules) {
    const tests = modules.flatMap((module) => [...module.children.allTests()].map((test) => ({
      file: path.relative(process.cwd(), module.moduleId).split(path.sep).join("/"),
      name: test.fullName,
      state: test.result().state,
    })));
    const skipped = silentSkips(tests);
    if (skipped.length === 0) return;
    console.error(`\n${skipped.length} test(s) skipped without a reason in scripts/vitest-no-silent-skips.mjs:`);
    for (const { file, name } of skipped) console.error(`- ${file} > ${name}`);
    console.error("Converter and page engines missing? Run: node scripts/ensure-engines.mjs");
    process.exitCode = 1;
  }
}
