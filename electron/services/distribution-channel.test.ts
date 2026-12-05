import { describe, expect, it } from "vitest";
import { detectDistributionChannel, isStoreDistribution } from "./distribution-channel";

describe("detectDistributionChannel", () => {
  it("detects Flathub from FLATPAK_ID", () => {
    expect(detectDistributionChannel({ FLATPAK_ID: "io.github.Higino_Neto.Lyceum" }, false)).toBe("flathub");
  });

  it("detects Snap only when both SNAP and SNAP_NAME are set", () => {
    expect(detectDistributionChannel({ SNAP: "/snap/lyceum/12", SNAP_NAME: "lyceum" }, false)).toBe("snap");
    expect(detectDistributionChannel({ SNAP: "/snap/lyceum/12" }, false)).toBe("github");
  });

  it("detects the Microsoft Store from process.windowsStore", () => {
    expect(detectDistributionChannel({}, true)).toBe("microsoft-store");
  });

  it("falls back to GitHub releases", () => {
    expect(detectDistributionChannel({}, false)).toBe("github");
    expect(isStoreDistribution("github")).toBe(false);
    expect(isStoreDistribution("snap")).toBe(true);
  });
});
