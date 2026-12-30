#!/usr/bin/env node
/**
 * How much Lyceum is used, from what GitHub already counts: `npm run stats`.
 * The app sends nothing for this. Each run keeps a copy of the counters in
 * ~/.local/share/lyceum-stats, so later runs can say what changed since.
 * Needs `gh`, signed in as someone who can push to the repository (visits).
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const gh = (route, ...more) => JSON.parse(execFileSync("gh", ["api", `repos/{owner}/{repo}/${route}`, ...more], { encoding: "utf8", maxBuffer: 1 << 26 }));

/** What a file of a release is for; null for the ones nobody downloads by hand. */
export function kindOf(name) {
  if (/\.(blockmap|sig|txt)$/i.test(name)) return null;
  if (/^latest.*\.yml$/i.test(name)) return "check";
  if (/\.json$|OTA\.zip$/i.test(name)) return null;
  if (/\.exe$/i.test(name)) return "Windows";
  if (/\.(AppImage|deb|rpm)$/i.test(name)) return "Linux";
  if (/\.(dmg|pkg)$/i.test(name)) return "macOS";
  if (/\.apk$/i.test(name)) return "Android";
  return null;
}

/** Downloads by system, and the times an installed desktop app looked for an update. */
export function count(releases) {
  const systems = {};
  let checks = 0;
  for (const { assets } of releases) {
    for (const { name, download_count: times } of assets) {
      const kind = kindOf(name);
      if (kind === "check") checks += times;
      else if (kind) systems[kind] = (systems[kind] ?? 0) + times;
    }
  }
  return { systems, checks, downloads: Object.values(systems).reduce((sum, times) => sum + times, 0) };
}

function main() {
  const releases = gh("releases?per_page=100", "--paginate", "--slurp").flat();
  const now = { at: new Date().toISOString(), ...count(releases) };
  const folder = path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share"), "lyceum-stats");
  const file = path.join(folder, "history.jsonl");
  const history = fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];

  const since = (days) => history.filter(({ at }) => Date.now() - Date.parse(at) >= days * 864e5 * 0.9).pop();
  const rows = [["Downloads", now.downloads], ...Object.entries(now.systems).map(([name, times]) => [`  ${name}`, times]), ["Update checks (desktop apps opened)", now.checks]];
  console.log("\nSince the first release");
  for (const [name, times] of rows) console.log(`${name.padEnd(40)}${String(times).padStart(7)}`);
  for (const [label, days] of [["day", 1], ["week", 7]]) {
    const before = since(days);
    if (before) console.log(`\nSince ${before.at.slice(0, 16).replace("T", " ")} (about a ${label}): ${now.downloads - before.downloads} downloads, ${now.checks - before.checks} update checks`);
  }
  const latest = releases.find(({ draft, prerelease }) => !draft && !prerelease);
  if (latest) console.log(`\n${latest.tag_name}: ${count([latest]).downloads} downloads`);

  try {
    const views = gh("traffic/views");
    console.log(`\nVisits to the repository, last 14 days: ${views.count}, by ${views.uniques} people`);
    for (const { referrer, uniques } of gh("traffic/popular/referrers")) console.log(`  from ${referrer.padEnd(33)}${String(uniques).padStart(7)}`);
  } catch {
    console.log("\nVisits need push access to the repository.");
  }

  fs.mkdirSync(folder, { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify(now)}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) main();
