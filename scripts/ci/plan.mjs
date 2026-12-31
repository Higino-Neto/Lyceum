/**
 * Decides whether the Quality workflow has code to check, and writes
 * `code=true|false` to the outputs of the step. There is none when
 *  - this same commit already passed the gate (a branch pushed to main), or
 *  - only documents changed since main.
 * In doubt it answers true.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { qualityState, readChecks } from "../release/require-quality.mjs";

export function onlyDocuments(files) {
  return files.length > 0 && files.every((file) => /^docs\/|^[^/]+\.md$/.test(file));
}

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();

/** Everything between main, always checked, and this commit. */
function changedFiles({ event, ref, before }) {
  // A pull request is checked out merged into its base, the first parent.
  const base = event === "pull_request" ? "HEAD^1" : ref === "refs/heads/main" ? before : git("merge-base", "origin/main", "HEAD");
  return git("diff", "--name-only", "--no-renames", base, "HEAD").split("\n").filter(Boolean);
}

function plan(env) {
  const event = env.GITHUB_EVENT_NAME;
  try {
    if (event === "push" && qualityState(readChecks(env.GITHUB_SHA)) === "passed") return [false, "this commit already passed"];
    const files = changedFiles({ event, ref: env.GITHUB_REF, before: env.BEFORE });
    return onlyDocuments(files) ? [false, "only documents changed"] : [true, `${files.length} file(s) changed`];
  } catch (error) {
    return [true, `could not tell what changed: ${error.message}`];
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [code, reason] = plan(process.env);
  console.log(`${code ? "Checking the code" : "No code to check"}: ${reason}`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `code=${code}\n`);
}
