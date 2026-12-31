#!/usr/bin/env node
/**
 * Every check of the project, in one list: this computer, the pre-push hook and
 * the jobs of .github/workflows/quality.yml all run them from here.
 *
 *   npm run check          # static checks and all the tests (before a push to main)
 *   npm run check:quick    # static checks and the tests of what changed (while coding, before other pushes)
 *   npm run check:ci       # everything GitHub runs on Linux, build included
 *   node scripts/check.mjs static | tests [--shard=1/2] | build
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const STATIC = [
  "npm run --silent typecheck",
  "npm run --silent typecheck:strict",
  "npm run --silent lint",
  "npm run --silent check:architecture",
  "npm run --silent check:tokens",
  "npm run --silent check:docs",
];

/** They measure time on big inputs: worth it before main and on GitHub, not at every push. */
const SLOW_TESTS = ["src/test/conversionPerf.test.ts", "src/test/languageLearning/performance.test.ts"];

/** How much may run at once. A computer in use keeps cores and memory for its owner. */
export function limits({ cores, freeGb, ci }) {
  if (ci) return { tasks: cores, workers: cores };
  const workers = Math.max(1, Math.min(freeGb < 6 ? 3 : 6, cores - 2));
  return { tasks: freeGb < 6 ? 1 : 3, workers };
}

/** Memory that programs can still take; os.freemem() leaves out what is only cache. */
function freeGb() {
  try {
    return Number(/MemAvailable:\s+(\d+)/.exec(fs.readFileSync("/proc/meminfo", "utf8"))[1]) / 1024 ** 2;
  } catch {
    return os.freemem() / 1024 ** 3;
  }
}

/** The commit this branch left main at; null when there is no main to compare with. */
function branchPoint() {
  try {
    return execFileSync("git", ["merge-base", "HEAD", "origin/main"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

function run(command) {
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn(command, { cwd: root, shell: true, env: { ...process.env, CI: "true", FORCE_COLOR: "1" } });
    const output = [];
    child.stdout.on("data", (chunk) => output.push(chunk));
    child.stderr.on("data", (chunk) => output.push(chunk));
    child.once("close", (code) => {
      const seconds = ((Date.now() - started) / 1000).toFixed(1);
      console.log(`${code === 0 ? "ok  " : "FAIL"} ${seconds.padStart(6)}s  ${command.replace("npm run --silent ", "")}`);
      // A check that passed has nothing to say; one that failed says it whole.
      if (code !== 0 || process.env.GITHUB_ACTIONS) process.stdout.write(Buffer.concat(output));
      resolve(code === 0);
    });
  });
}

/** Runs all of them, even after one fails: a push shows every problem at once. */
async function runAll(commands, atOnce) {
  const queue = [...commands];
  let passed = true;
  await Promise.all(Array.from({ length: Math.min(atOnce, queue.length) }, async () => {
    while (queue.length > 0) passed = (await run(queue.shift())) && passed;
  }));
  return passed;
}

async function main(args) {
  const { tasks, workers } = limits({ cores: os.availableParallelism(), freeGb: freeGb(), ci: Boolean(process.env.GITHUB_ACTIONS) });
  const options = args.filter((arg) => arg.startsWith("--")).join(" ");
  const parts = args.filter((arg) => !arg.startsWith("--"));
  if (parts.length === 0) parts.push("static", "tests");
  const unknown = parts.find((part) => !["quick", "static", "tests", "build"].includes(part));
  if (unknown) throw new Error(`Unknown part: ${unknown}`);

  const vitest = `npx vitest run --maxWorkers=${workers} ${options}`.trim();
  const started = Date.now();
  let passed = true;
  if (parts.includes("quick")) {
    const base = branchPoint();
    const changed = base ? `--changed=${base} --passWithNoTests ${SLOW_TESTS.map((file) => `--exclude=${file}`).join(" ")}` : "";
    passed = await runAll([...STATIC, `${vitest} ${changed}`], tasks);
  } else {
    if (parts.includes("static")) passed = await runAll(STATIC, tasks);
    // Alone: the tests already take every core they are allowed.
    if (parts.includes("tests")) passed = (await runAll(["node scripts/ensure-engines.mjs", "node scripts/ensure-node-native.mjs"], 2)) && (await run(vitest)) && passed;
    if (parts.includes("build")) passed = (await run("npm run --silent build:app")) && passed;
  }
  console.log(`${passed ? "All checks passed" : "Checks failed"} (${Math.round((Date.now() - started) / 1000)}s).`);
  if (!passed) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) await main(process.argv.slice(2));
