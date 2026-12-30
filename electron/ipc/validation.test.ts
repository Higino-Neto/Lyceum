import { describe, expect, it } from "vitest";
import {
  nonEmptyString,
  positiveInteger,
} from "./validation";

describe("IPC payload validation", () => {
  it("normalizes bounded strings", () => {
    expect(nonEmptyString("  Lyceum  ", "name")).toBe("Lyceum");
    expect(() => nonEmptyString(" ", "name")).toThrow("name: must not be empty");
  });

  it("rejects invalid identifiers", () => {
    expect(positiveInteger(3, "id")).toBe(3);
    expect(() => positiveInteger(0, "id")).toThrow("positive integer");
  });
});
