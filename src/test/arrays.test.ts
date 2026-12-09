// @vitest-environment node
import { describe, expect, it } from "vitest";
import { maxOf, minOf, pushAll } from "../lib/lyceum/arrays";

describe("array helpers for large inputs", () => {
  it("handle a million values without overflowing the stack", () => {
    const values = Array.from({ length: 1_000_000 }, (_, index) => (index * 7919) % 1_000_003);
    expect(() => Math.max(...values)).toThrow(RangeError);
    expect(maxOf(values)).toBe(values.reduce((a, b) => Math.max(a, b)));
    expect(minOf(values)).toBe(values.reduce((a, b) => Math.min(a, b)));
    const target = [1];
    pushAll(target, values);
    expect(target).toHaveLength(1_000_001);
  });

  it("match Math.max/min on empty input", () => {
    expect(maxOf([])).toBe(-Infinity);
    expect(minOf([])).toBe(Infinity);
  });
});
