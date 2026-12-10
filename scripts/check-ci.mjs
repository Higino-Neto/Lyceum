#!/usr/bin/env node
// Runs the same commands as the "Quality" GitHub workflow, in the same order.
// The steps are read from .github/workflows/quality.yml, so the local check
// cannot drift from CI. `npm ci` is skipped unless --clean is given (it wipes
// node_modules, which is slow; CI always starts from a clean install).
//
//   npm run check:ci            # every step after `npm ci`
//   npm run check:ci -- --clean # also run `npm ci` first, exactly like CI
//   npm run check:ci -- --list  # print the steps without running them
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const workflowPath = path.join(root, ".github/workflows/quality.yml");
const args = new Set(process.argv.slice(2));

function readSteps() {
  const steps = [];
  for (const line of readFileSync(workflowPath, "utf8").split(/\r?\n/)) {
    const match = /^\s*-\s+run:\s*(.+?)\s*$/.exec(line);
    if (match) steps.push(match[1]);
    else if (/^\s*(-\s+)?run:\s*[|>]/.test(line)) {
      throw new Error(`check-ci: multi-line run steps are not supported (${workflowPath}): ${line.trim()}`);
    }
  }
  if (steps.length === 0) throw new Error(`check-ci: no run steps found in ${workflowPath}`);
  return steps;
}

const steps = readSteps().filter((step) => args.has("--clean") || step !== "npm ci");

if (args.has("--list")) {
  for (const step of steps) console.log(step);
  process.exit(0);
}

// Node resolves packages up the directory tree. In a checkout nested in
// another one (e.g. a git worktree under the main clone), a package missing
// from this package-lock can still load from the outer node_modules, so the
// check passes here and fails on CI's clean install.
for (let dir = path.dirname(root); dir !== path.dirname(dir); dir = path.dirname(dir)) {
  if (existsSync(path.join(dir, "node_modules"))) {
    console.warn(`check:ci warning: ${path.join(dir, "node_modules")} exists above this checkout; packages missing from package-lock.json may resolve from it locally but not on CI.`);
  }
}

const started = Date.now();
for (const [index, step] of steps.entries()) {
  console.log(`\n[check:ci ${index + 1}/${steps.length}] ${step}`);
  const result = spawnSync(step, { cwd: root, stdio: "inherit", shell: true, env: { ...process.env, CI: "true" } });
  if (result.status !== 0) {
    console.error(`\ncheck:ci failed at step ${index + 1}/${steps.length}: ${step}`);
    process.exit(result.status ?? 1);
  }
}
console.log(`\ncheck:ci passed (${steps.length} steps, ${Math.round((Date.now() - started) / 1000)}s).`);
