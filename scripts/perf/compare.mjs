#!/usr/bin/env node
/** Prints a before/after table for two bench.mjs result files. */
import fs from "node:fs";

const [beforePath, afterPath] = process.argv.slice(2);
if (!beforePath || !afterPath) {
  console.error("usage: node scripts/perf/compare.mjs before.json after.json");
  process.exit(1);
}
const before = JSON.parse(fs.readFileSync(beforePath, "utf8"));
const after = JSON.parse(fs.readFileSync(afterPath, "utf8"));
const metrics = [["readyMs", "ready ms"], ["firstRenderMs", "1st render ms"], ["pssMb", "PSS MB"], ["cpuMs", "CPU ms"]];

console.log(`${before.label} → ${after.label}${after.lowend ? " (low-end)" : ""}\n`);
console.log(["scenario", ...metrics.map(([, label]) => label)].map((cell, index) => (index ? cell.padStart(24) : cell.padEnd(18))).join(""));
for (const name of Object.keys(after.scenarios)) {
  const b = before.scenarios[name]?.median;
  const a = after.scenarios[name].median;
  const failures = `${before.scenarios[name]?.failures ?? 0}/${after.scenarios[name].failures ?? 0}`;
  const cells = metrics.map(([key]) => {
    if (!b || typeof b[key] !== "number" || typeof a[key] !== "number") return "—";
    const delta = ((a[key] - b[key]) / b[key]) * 100;
    return `${Math.round(b[key])} → ${Math.round(a[key])} (${delta > 0 ? "+" : ""}${delta.toFixed(0)}%)`;
  });
  console.log([name.padEnd(18), ...cells.map((cell) => cell.padStart(24)), `   failures ${failures}`].join(""));
}
