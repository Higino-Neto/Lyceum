// Writes bash/zsh/fish completion scripts for the built CLI into dist-cli/completions.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cli = path.join(root, "dist-cli", "lyceum.js");
const outDir = path.join(root, "dist-cli", "completions");
fs.mkdirSync(outDir, { recursive: true });
const targets = { bash: "lyceum", zsh: "_lyceum", fish: "lyceum.fish" };
for (const [shell, file] of Object.entries(targets)) {
  const script = execFileSync(process.execPath, [cli, "completion", shell], { encoding: "utf8" });
  fs.writeFileSync(path.join(outDir, file), script);
}
console.log(`CLI completions written to ${path.relative(root, outDir)}`);
