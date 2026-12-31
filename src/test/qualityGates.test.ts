import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { limits } from "../../scripts/check.mjs";
import { onlyDocuments } from "../../scripts/ci/plan.mjs";
import { needsOwnProcess, splitTests } from "../../scripts/test-projects.mjs";
import { silentSkips } from "../../scripts/vitest-no-silent-skips.mjs";
import { qualityState } from "../../scripts/release/require-quality.mjs";

const gate = (status: string, conclusion: string | null, app = "github-actions") => ({ name: "gate", status, conclusion, app });

describe("release only from a commit that passed Quality", () => {
  it("needs a gate that passed", () => {
    expect(qualityState([])).toBe("missing");
    expect(qualityState([gate("completed", "failure")])).toBe("failed");
    expect(qualityState([gate("completed", "cancelled")])).toBe("failed");
    expect(qualityState([gate("in_progress", null)])).toBe("running");
    expect(qualityState([gate("completed", "success")])).toBe("passed");
  });

  it("takes one good run of the same commit, but not a check of another app", () => {
    expect(qualityState([gate("completed", "cancelled"), gate("completed", "success")])).toBe("passed");
    expect(qualityState([gate("completed", "success", "someone-else")])).toBe("missing");
  });

  it("is required before publishing", () => {
    const release = readFileSync(".github/workflows/main.yml", "utf8");
    expect(release).toMatch(/publish-release:[\s\S]*?needs: \[[^\]]*\bquality\b/);
  });
});

describe("skipped tests on CI", () => {
  it("fails for those not on the list", () => {
    const tests = [
      { file: "a.test.ts", name: "one", state: "skipped" },
      { file: "b.test.ts", name: "two", state: "skipped" },
      { file: "b.test.ts", name: "three", state: "passed" },
    ];
    expect(silentSkips(tests, new Set(["a.test.ts"])).map((test: { name: string }) => test.name)).toEqual(["two"]);
  });
});

describe("gate of the Quality workflow", () => {
  it("waits for every other job", () => {
    const workflow = readFileSync(".github/workflows/quality.yml", "utf8");
    const jobs = [...workflow.slice(workflow.indexOf("\njobs:")).matchAll(/^ {2}([\w-]+):$/gm)].map((match) => match[1]);
    const needs = /needs: \[([^\]]+)\]/.exec(workflow)?.[1]?.split(",").map((job) => job.trim());
    expect(needs?.sort()).toEqual(jobs.filter((job) => job !== "gate").sort());
  });
});

describe("what a push has to go through", () => {
  it("is lighter only when nothing but documents changed", () => {
    expect(onlyDocuments(["docs/release.md", "README.md"])).toBe(true);
    expect(onlyDocuments(["docs/release.md", "src/App.tsx"])).toBe(false);
    expect(onlyDocuments(["src/notes.md"])).toBe(false);
    // Nothing found is not the same as nothing changed.
    expect(onlyDocuments([])).toBe(false);
  });

  it("leaves room for whoever is using the computer", () => {
    expect(limits({ cores: 16, freeGb: 10, ci: false })).toEqual({ tasks: 3, workers: 6 });
    expect(limits({ cores: 16, freeGb: 4, ci: false })).toEqual({ tasks: 1, workers: 3 });
    expect(limits({ cores: 2, freeGb: 10, ci: false }).workers).toBe(1);
    expect(limits({ cores: 4, freeGb: 1, ci: true })).toEqual({ tasks: 4, workers: 4 });
  });
});

describe("tests that share a process", () => {
  it("are only those that leave nothing behind", () => {
    expect(needsOwnProcess('expect(add(1, 2)).toBe(3); if (process.env.HOME === "/x") run();')).toBe(false);
    for (const line of ['vi.mock("electron")', "vi.useFakeTimers()", "process.env.X = root", "vi.spyOn(console, 'log')", "// @vitest-environment jsdom", 'await setLanguage("fr")']) {
      expect(needsOwnProcess(line), line).toBe(true);
    }
  });

  it("does not leave any file out", () => {
    const { shared, apart } = splitTests(process.cwd());
    expect(shared).toContain("src/test/releaseConfig.test.ts");
    expect(apart).toContain("electron/services/device-books.test.ts");
    expect(new Set([...shared, ...apart]).size).toBe(shared.length + apart.length);
  });
});
