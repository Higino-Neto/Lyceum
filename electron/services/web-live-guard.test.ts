import { describe, expect, it } from "vitest";
import {
  browserLikeUserAgent,
  hardenWebviewAttach,
  isAllowedLivePermission,
  isTrustedEmbedderUrl,
  type MutableWebPreferences,
  type WebviewAttachParams,
} from "./web-live-guard";
import { WEB_READER_PARTITION } from "../../src/core/reader/webNavigationPolicy";

describe("hardenWebviewAttach", () => {
  it("forces the hardened preferences whatever the page asked for", () => {
    const webPreferences: MutableWebPreferences = {
      preload: "/tmp/evil.js",
      preloadURL: "file:///tmp/evil.js",
      nodeIntegration: true,
      nodeIntegrationInSubFrames: true,
      contextIsolation: false,
      sandbox: false,
      webSecurity: false,
      allowRunningInsecureContent: true,
      webviewTag: true,
      enableBlinkFeatures: "SomethingExperimental",
      experimentalFeatures: true,
      partition: "persist:other",
    };
    const params: WebviewAttachParams = {
      src: "https://d2l.ai/",
      preload: "file:///tmp/evil.js",
      partition: "persist:other",
      allowpopups: "true",
      nodeintegration: "on",
      webpreferences: "nodeIntegration=yes",
      disablewebsecurity: "true",
    };
    expect(hardenWebviewAttach(webPreferences, params)).toBe(true);
    expect(webPreferences.preload).toBeUndefined();
    expect(webPreferences.preloadURL).toBeUndefined();
    expect(webPreferences.enableBlinkFeatures).toBeUndefined();
    expect(webPreferences).toMatchObject({
      partition: WEB_READER_PARTITION,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      nodeIntegrationInWorker: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      plugins: false,
      experimentalFeatures: false,
      disablePopups: false,
    });
    expect(params.preload).toBeUndefined();
    expect(params.webpreferences).toBeUndefined();
    expect(params).toMatchObject({ partition: WEB_READER_PARTITION, allowpopups: false, nodeintegration: false, disablewebsecurity: false });
  });

  it("refuses sources that are not http(s)", () => {
    for (const src of ["file:///etc/passwd", "javascript:alert(1)", "data:text/html,x", "about:blank", "", undefined]) {
      expect(hardenWebviewAttach({}, { src })).toBe(false);
    }
  });
});

describe("live page helpers", () => {
  it("only trusts the app's own pages as embedders", () => {
    expect(isTrustedEmbedderUrl("file:///opt/Lyceum/resources/app.asar/dist/index.html#/reading")).toBe(true);
    expect(isTrustedEmbedderUrl("http://localhost:5173/reading", "http://localhost:5173/")).toBe(true);
    expect(isTrustedEmbedderUrl("http://localhost:5174/reading", "http://localhost:5173/")).toBe(false);
    expect(isTrustedEmbedderUrl("https://evil.example/", "http://localhost:5173/")).toBe(false);
    expect(isTrustedEmbedderUrl("https://evil.example/", null)).toBe(false);
  });

  it("allows only sanitized clipboard writes", () => {
    expect(isAllowedLivePermission("clipboard-sanitized-write")).toBe(true);
    for (const permission of ["media", "geolocation", "notifications", "clipboard-read", "openExternal", "fullscreen", "hid", "serial"]) {
      expect(isAllowedLivePermission(permission)).toBe(false);
    }
  });

  it("drops Electron and app tokens from the user agent", () => {
    const ua = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) lyceum/1.21.0 Chrome/124.0.6367.243 Electron/30.5.1 Safari/537.36";
    expect(browserLikeUserAgent(ua)).toBe("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.6367.243 Safari/537.36");
  });
});
