// @vitest-environment node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createProgram } from "../../cli/program";

const root = path.resolve(__dirname, "../../..");
const launcher = path.join(root, "resources/cli/lyceum");

describe("Linux /usr/bin/lyceum launcher", () => {
  it("routes every CLI command to the CLI and everything else to the app", () => {
    const source = fs.readFileSync(launcher, "utf8");
    const caseLine = source.split("\n").find((line) => line.trim().startsWith("convert|"))!;
    const routed = caseLine.trim().replace(/\)$/, "").split("|");
    for (const command of createProgram("0").commands) expect(routed).toContain(command.name);

    // Run it against a fake install whose "app binary" prints its arguments.
    const appDir = fs.mkdtempSync(path.join(os.tmpdir(), "lyceum-launcher-"));
    try {
      fs.mkdirSync(path.join(appDir, "resources/cli"), { recursive: true });
      fs.copyFileSync(launcher, path.join(appDir, "resources/cli/lyceum"));
      fs.chmodSync(path.join(appDir, "resources/cli/lyceum"), 0o755);
      fs.writeFileSync(path.join(appDir, "lyceum"), `#!/bin/sh\necho "node=\${ELECTRON_RUN_AS_NODE:-0} $*"\n`);
      fs.chmodSync(path.join(appDir, "lyceum"), 0o755);
      const run = (...args: string[]) => execFileSync(path.join(appDir, "resources/cli/lyceum"), args, { encoding: "utf8", env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined, LYCEUM_CLI: undefined } }).trim();
      expect(run("convert", "a.epub", "b.pdf")).toBe(`node=1 ${appDir}/resources/app.asar/dist-cli/lyceum.js convert a.epub b.pdf`);
      expect(run("--version")).toContain("node=1");
      expect(run("book.epub")).toBe("node=0 book.epub");
      expect(run()).toBe("node=0");
    } finally {
      fs.rmSync(appDir, { recursive: true, force: true });
    }
  });

  it("is shipped by electron-builder and linked by the package scripts", () => {
    const config = fs.readFileSync(path.join(root, "electron-builder.json5"), "utf8");
    expect(config).toContain(`"from": "resources/cli/lyceum"`);
    expect(config).toContain(`"dist-cli/lyceum.js"`);
    const afterInstall = fs.readFileSync(path.join(root, "scripts/linux-after-install.sh"), "utf8");
    expect(afterInstall).toContain(`CLI_DIR="$APP_DIR/resources/cli"`);
    const afterRemove = fs.readFileSync(path.join(root, "scripts/linux-after-remove.sh"), "utf8");
    expect(afterRemove).toContain("/opt/Lyceum/resources/cli/lyceum");
  });
});
