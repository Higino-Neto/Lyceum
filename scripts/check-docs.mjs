// Fails when a document points to a file of this repository that does not exist.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const documents = execFileSync("git", ["ls-files", "*.md", ":!vendor", ":!docs/_drafts"], { encoding: "utf8" })
  .split("\n").filter((file) => file && fs.existsSync(file));
const SOURCE_PATH = /(?<![\w./-])(?:src|electron|scripts|resources|config|docs|packaging)\/[\w./-]+\.(?:tsx?|mjs|cjs|sh|md|css|sql|json5?|ya?ml)\b/g;
const LINK = /\]\((?!https?:|mailto:|#)([^)#\s]+)(?:#[^)]*)?\)/g;
/** Built during `npm run build`, or kept in the lyceum-mobile repository. */
const ELSEWHERE = new Set(["scripts/release.sh"]);

const missing = [];
for (const file of documents) {
  const text = fs.readFileSync(file, "utf8");
  for (const [target] of text.matchAll(SOURCE_PATH)) {
    if (!ELSEWHERE.has(target) && !fs.existsSync(path.join(root, target))) missing.push(`${file}: ${target}`);
  }
  for (const [, target] of text.matchAll(LINK)) {
    if (!fs.existsSync(path.resolve(path.dirname(file), decodeURI(target)))) missing.push(`${file}: ${target}`);
  }
}

if (missing.length > 0) {
  console.error("Documents point to files that do not exist:\n" + [...new Set(missing)].map((line) => `- ${line}`).join("\n"));
  process.exitCode = 1;
} else {
  console.log(`Document links are valid (${documents.length} files).`);
}
