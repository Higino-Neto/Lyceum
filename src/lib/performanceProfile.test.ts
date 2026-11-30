import { describe, expect, it } from "vitest";
import { isModestHardware, resolveEconomyMode } from "./performanceProfile";

const strong = { cpus: 8, memoryGb: 16, gpuAccelerated: true };

describe("performance profile", () => {
  it("treats dual-core, 4 GB or software rendering as modest", () => {
    expect(isModestHardware(strong)).toBe(false);
    expect(isModestHardware({ ...strong, cpus: 2 })).toBe(true);
    expect(isModestHardware({ ...strong, memoryGb: 4 })).toBe(true);
    expect(isModestHardware({ ...strong, gpuAccelerated: false })).toBe(true);
  });

  it("resolves the mode", () => {
    expect(resolveEconomyMode("auto", strong)).toBe(false);
    expect(resolveEconomyMode("auto", { ...strong, cpus: 2 })).toBe(true);
    expect(resolveEconomyMode("economy", strong)).toBe(true);
    expect(resolveEconomyMode("max", { ...strong, cpus: 2 })).toBe(false);
  });
});
