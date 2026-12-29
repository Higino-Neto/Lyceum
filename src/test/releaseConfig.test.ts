import { describe, expect, it } from "vitest";
import { checkAndroidFeed } from "../../scripts/release/android-app.mjs";
import { androidVersionCode, assertStableVersion, expectedArtifacts } from "../../scripts/release/release-config.mjs";

describe("global release contract", () => {
  it("derives a monotonic Android code from stable SemVer", () => {
    expect(androidVersionCode("1.8.28")).toBe(1_008_028);
    expect(androidVersionCode("1.9.0")).toBeGreaterThan(androidVersionCode("1.8.999"));
    expect(() => assertStableVersion("1.9.0-beta.1")).toThrow("stable SemVer");
  });

  it("only takes an Android app that the feed describes", () => {
    const file = { size: 10, sha256: "a".repeat(64) };
    const feed = { version: "2.1.0", versionCode: 2_001_000, apkUrl: "https://github.com/Higino-Neto/Lyceum/releases/download/v1.9.0/Lyceum-Android.apk", sizeBytes: 10, sha256: file.sha256, notes: "- New" };
    expect(() => checkAndroidFeed(feed, "1.9.0", file)).not.toThrow();
    expect(() => checkAndroidFeed(feed, "1.9.1", file)).toThrow("points to");
    expect(() => checkAndroidFeed({ ...feed, versionCode: 2_000_000 }, "1.9.0", file)).toThrow("wrong version");
    expect(() => checkAndroidFeed(feed, "1.9.0", { ...file, size: 11 })).toThrow("another APK");
  });

  it("requires every official platform in the same artifact set", () => {
    const artifacts = expectedArtifacts("1.9.0");
    expect(artifacts).toContain("Lyceum-1.9.0-Windows-Legacy-x64-Setup.exe");
    expect(artifacts).toContain("Lyceum-1.9.0-Linux-x86_64.rpm");
    expect(artifacts).toContain("Lyceum-Android.apk");
    expect(artifacts).toContain("lyceum-android.json");
    expect(artifacts).toContain("latest.yml");
    expect(artifacts).toContain("latest-arm64.yml");
    expect(artifacts).toContain("latest-linux.yml");
  });
});
