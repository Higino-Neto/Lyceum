import path from "node:path";
import { describe, expect, it } from "vitest";
import { developmentProfile } from "./development-profile";

const appData = path.resolve("/config");
const elsewhere = path.resolve("/tmp/throwaway");

describe("developmentProfile", () => {
  it("never moves the installed app, even when asked by the environment", () => {
    expect(developmentProfile({ packaged: true, appData, override: elsewhere })).toBeNull();
  });
  it("keeps the source build away from the real library", () => {
    expect(developmentProfile({ packaged: false, appData })).toBe(path.join(appData, "lyceum-dev"));
  });
  it("accepts another folder, only as a full path", () => {
    expect(developmentProfile({ packaged: false, appData, override: elsewhere, chosen: true })).toBe(elsewhere);
    expect(developmentProfile({ packaged: false, appData, override: "here" })).toBe(path.join(appData, "lyceum-dev"));
  });
  it("respects --user-data-dir", () => {
    expect(developmentProfile({ packaged: false, appData, chosen: true })).toBeNull();
  });
});
