import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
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
