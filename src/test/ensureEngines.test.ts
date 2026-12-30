import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { copyEngines, missingEngines } from "../../scripts/ensure-engines.mjs";

const reader = process.platform === "win32" ? "lyceum-reader.exe" : "lyceum-reader";
let root: string;

function folder(name: string, files: string[] = []) {
  const target = path.join(root, name);
  for (const file of files) {
    const full = path.join(target, "resources", file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, `${name}:${file}`);
  }
  return target;
}

const converter = ["convert-engine/lyceum_wasm.cjs", "convert-engine/lyceum_wasm_bg.wasm", "convert-engine/capabilities.json"];

describe("engines of a new worktree", () => {
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "lyceum-engines-test-"));
    vi.spyOn(console, "log").mockImplementation(() => undefined);
  });
  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("come from the first worktree that has each one whole", () => {
    const fresh = folder("fresh");
    const half = folder("half", converter.slice(0, 1));
    const whole = folder("whole", [`page-engine/${reader}`, ...converter]);
    expect(copyEngines(fresh, [half, whole])).toEqual([]);
    expect(fs.readFileSync(path.join(fresh, "resources", converter[0]!), "utf8")).toBe(`whole:${converter[0]}`);
  });

  it("are left alone when present, and reported when nobody has them", () => {
    const own = folder("own", [`page-engine/${reader}`]);
    expect(copyEngines(own, [folder("other", [`page-engine/${reader}`])])).toEqual(["convert-engine"]);
    expect(fs.readFileSync(path.join(own, "resources", "page-engine", reader), "utf8")).toBe(`own:page-engine/${reader}`);
    expect(missingEngines(own)).toEqual(["convert-engine"]);
  });
});
