/**
 * Which test files may run in the same process, one after the other.
 *
 * Starting a process for each file took longer than the tests. A file shares
 * one unless it could leave something behind for the next: it replaces modules,
 * globals, the environment or the language, or it needs a DOM.
 */
import fs from "node:fs";
import path from "node:path";

const LEAVES_TRACES = /\bvi\.(?:mock|doMock|resetModules|stubGlobal|stubEnv|useFakeTimers|setSystemTime|spyOn)\b|process\.env(?:\.\w+|\[[^\]]+\])\s*=[^=]|\bdelete process\.env|(?:globalThis|window)(?:\.\w+| as [^)]+\)\.\w+)\s*=[^=]|defineProperty\((?:globalThis|process|window)\b|testLanguage|\b(?:changeLanguage|setLanguage|setMainTextLanguage)\(|@vitest-environment\s+jsdom/;

export function needsOwnProcess(source) {
  return LEAVES_TRACES.test(source);
}

/** The .test.ts files under src/ and electron/, split in { shared, apart }. */
export function splitTests(root) {
  const files = ["src", "electron"].flatMap((folder) => fs.readdirSync(path.join(root, folder), { recursive: true })
    .map((file) => `${folder}/${String(file).split(path.sep).join("/")}`)
    .filter((file) => /\.(?:test|spec)\.ts$/.test(file)));
  const apart = files.filter((file) => needsOwnProcess(fs.readFileSync(path.join(root, file), "utf8")));
  return { shared: files.filter((file) => !apart.includes(file)), apart };
}
