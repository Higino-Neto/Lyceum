/**
 * Stops a release whose commit did not pass the Quality workflow.
 *
 *   node scripts/release/require-quality.mjs <commit> [--wait <minutes>]
 *
 * Reads the "gate" check of that exact commit; a run still going is waited for.
 * Needs the gh CLI, signed in (GH_TOKEN on CI).
 */
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

/** "passed", "failed", "running" or "missing". A commit pushed to two branches has two runs: one that passed is enough. */
export function qualityState(checks) {
  const gates = checks.filter((check) => check.name === "gate" && check.app === "github-actions");
  if (gates.length === 0) return "missing";
  if (gates.some((check) => check.conclusion === "success")) return "passed";
  return gates.some((check) => check.status !== "completed") ? "running" : "failed";
}

export function readChecks(commit) {
  const output = execFileSync("gh", [
    "api", `repos/{owner}/{repo}/commits/${commit}/check-runs?check_name=gate&filter=all&per_page=100`,
    "--jq", "[.check_runs[] | {name, status, conclusion, app: .app.slug}]",
  ], { encoding: "utf8" });
  return JSON.parse(output);
}

async function main([commit, flag, minutes]) {
  if (!/^[0-9a-f]{40}$/.test(commit ?? "")) throw new Error("Pass the full commit SHA");
  const deadline = Date.now() + (flag === "--wait" ? Number(minutes) : 0) * 60_000;
  for (;;) {
    const state = qualityState(readChecks(commit));
    if (state === "passed") return console.log(`Quality passed on ${commit}`);
    // "missing" is waited for too: the gate only shows up when the other jobs end.
    if (state === "failed" || Date.now() >= deadline) {
      throw new Error(`Quality ${state} on ${commit}. Push the commit to a branch, wait for the "gate" check to pass and run this again.`);
    }
    console.log(`Quality ${state}, waiting...`);
    await new Promise((resolve) => setTimeout(resolve, 15_000));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
