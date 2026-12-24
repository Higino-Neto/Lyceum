import { describe, expect, it, vi } from "vitest";
import {
  classifyCheckError,
  desktopUpdateChannel,
  feedUrlFromReleaseLocation,
  resolveDesktopFeedUrl,
} from "../../electron/services/desktop-release-resolver";

const REPO = "https://github.com/Higino-Neto/Lyceum";

function answer(status: number, location?: string) {
  return vi.fn(async () => ({ status, headers: new Headers(location ? { location } : {}) }) as Response);
}

describe("desktop release resolution", () => {
  it("reads the current version from the release page, not from the rate-limited API", async () => {
    const fetchMock = answer(302, `${REPO}/releases/tag/v1.28.0`);
    await expect(resolveDesktopFeedUrl(fetchMock as unknown as typeof fetch)).resolves.toBe(`${REPO}/releases/download/v1.28.0`);
    expect(fetchMock).toHaveBeenCalledWith(`${REPO}/releases/latest`, expect.anything());
  });

  it("only accepts stable product tags", () => {
    expect(feedUrlFromReleaseLocation(`${REPO}/releases/tag/mobile-v2.0.0`)).toBeNull();
    expect(feedUrlFromReleaseLocation(`${REPO}/releases/tag/v2.0.0-win7`)).toBeNull();
    expect(feedUrlFromReleaseLocation(null)).toBeNull();
  });

  it("tells a refused request from a missing connection", async () => {
    await expect(resolveDesktopFeedUrl(answer(429) as unknown as typeof fetch)).rejects.toMatchObject({ code: "check-failed" });
    const offline = vi.fn(async () => { throw new TypeError("fetch failed"); });
    await expect(resolveDesktopFeedUrl(offline as unknown as typeof fetch)).rejects.toMatchObject({ code: "offline" });
    expect(classifyCheckError(new Error("net::ERR_INTERNET_DISCONNECTED"))).toBe("offline");
    expect(classifyCheckError(new Error("Cannot find latest-linux.yml: 404"))).toBe("check-failed");
  });

  it("keeps Windows ARM64 on its own metadata feed", () => {
    expect(desktopUpdateChannel("win32", "arm64")).toBe("latest-arm64");
    expect(desktopUpdateChannel("win32", "x64")).toBe("latest");
    expect(desktopUpdateChannel("linux", "x64")).toBe("latest");
  });
});
