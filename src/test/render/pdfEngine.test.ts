// @vitest-environment node
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { chromiumHeadlessArgs, toCdpPrintParams } from "../../lib/lyceum/render/cdpRenderer";
import { bookPrintSettings } from "../../lib/lyceum/render/printBook";
import { findPrintHostJob, PRINT_HOST_SWITCH } from "../../lib/lyceum/render/printHostProtocol";
import { PdfRendererUnavailableError, resolvePaperSize } from "../../lib/lyceum/render/ports";
import { isPackagedElectronApp, resolvePdfEngine, type PdfEngineEnvironment } from "../../lib/lyceum/render/selectRenderer";

vi.mock("electron", () => ({ default: { BrowserWindow: class {} } }));

function environment(files: string[], extra: Partial<PdfEngineEnvironment> = {}): PdfEngineEnvironment {
  const set = new Set(files);
  return { env: { PATH: "/usr/bin:/bin" }, platform: "linux", exists: (file) => set.has(file), ...extra };
}

const PACKAGED = "/opt/Lyceum/lyceum";
const PACKAGED_ASAR = "/opt/Lyceum/resources/app.asar";
const DEV_ELECTRON = "/repo/node_modules/electron/dist/electron";
const APP_ENTRY = "/repo/dist-electron/main.js";

describe("resolvePdfEngine", () => {
  it("prefers the running packaged Electron", () => {
    const resolved = resolvePdfEngine({}, environment([PACKAGED, PACKAGED_ASAR, "/usr/bin/google-chrome"], { electronExecPath: PACKAGED }));
    expect(resolved).toEqual({ kind: "electron", binary: PACKAGED, source: "running Electron" });
  });

  it("uses a bare development Electron only with the built main entry", () => {
    const withEntry = resolvePdfEngine({ devElectronBinary: DEV_ELECTRON, appEntry: APP_ENTRY }, environment([DEV_ELECTRON, APP_ENTRY]));
    expect(withEntry).toMatchObject({ kind: "electron", binary: DEV_ELECTRON, appEntry: APP_ENTRY });
    const fallback = resolvePdfEngine({ devElectronBinary: DEV_ELECTRON, appEntry: APP_ENTRY }, environment([DEV_ELECTRON, "/usr/bin/chromium"]));
    expect(fallback).toMatchObject({ kind: "chromium", binary: "/usr/bin/chromium" });
  });

  it("lets an explicit Chrome path win over an implicit Electron", () => {
    const resolved = resolvePdfEngine(
      { chromePath: "/custom/chrome", devElectronBinary: DEV_ELECTRON, appEntry: APP_ENTRY },
      environment(["/custom/chrome", DEV_ELECTRON, APP_ENTRY]),
    );
    expect(resolved).toMatchObject({ kind: "chromium", binary: "/custom/chrome" });
    const fromEnv = resolvePdfEngine({}, environment(["/env/chrome"], { env: { PATH: "", LYCEUM_CHROME_PATH: "/env/chrome" } }));
    expect(fromEnv).toMatchObject({ kind: "chromium", binary: "/env/chrome" });
  });

  it("honours --pdf-engine", () => {
    const files = [PACKAGED, PACKAGED_ASAR, "/usr/bin/google-chrome-stable"];
    expect(resolvePdfEngine({ engine: "chromium" }, environment(files, { electronExecPath: PACKAGED })).kind).toBe("chromium");
    expect(resolvePdfEngine({ engine: "electron", electronPath: PACKAGED }, environment(files)).kind).toBe("electron");
    expect(() => resolvePdfEngine({ engine: "electron" }, environment(files))).toThrow(PdfRendererUnavailableError);
  });

  it("explains what it looked for when nothing is available", () => {
    try {
      resolvePdfEngine({ chromePath: "/missing/chrome" }, environment([]));
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(PdfRendererUnavailableError);
      expect((error as Error).message).toMatch(/No PDF engine available/);
      expect((error as PdfRendererUnavailableError).tried.join("\n")).toContain("/missing/chrome");
    }
  });

  it("recognises packaged apps on Linux and macOS layouts", () => {
    expect(isPackagedElectronApp(PACKAGED, (file) => file === PACKAGED_ASAR)).toBe(true);
    const mac = "/Applications/Lyceum.app/Contents/MacOS/Lyceum";
    expect(isPackagedElectronApp(mac, (file) => file === path.join("/Applications/Lyceum.app/Contents/Resources", "app.asar"))).toBe(true);
    expect(isPackagedElectronApp(DEV_ELECTRON, () => false)).toBe(false);
  });
});

describe("print settings", () => {
  it("maps book options and paper names to DevTools parameters in inches", () => {
    const params = toCdpPrintParams(bookPrintSettings({ pdfPageSize: "A5", pdfGenerateOutline: false }));
    expect(params).toMatchObject({ paperWidth: resolvePaperSize("A5").width, paperHeight: resolvePaperSize("A5").height, generateDocumentOutline: false, transferMode: "ReturnAsStream", preferCSSPageSize: true });
    expect(toCdpPrintParams({ margins: { top: 1, bottom: 0.5, left: 0.25, right: 0.25 } })).toMatchObject({ marginTop: 1, marginBottom: 0.5 });
  });

  it("maps the same settings to Electron printToPDF options", async () => {
    const { toElectronPrintOptions } = await import("../../../electron/infrastructure/electron-pdf-renderer");
    expect(toElectronPrintOptions(bookPrintSettings({ pdfPageSize: "Letter" }))).toMatchObject({ pageSize: "Letter", generateDocumentOutline: true, printBackground: true });
    expect(toElectronPrintOptions({ pageSize: { width: 5, height: 7 } }).pageSize).toEqual({ width: 5, height: 7 });
  });

  it("runs Chromium headless with a throwaway profile and pipe transport", () => {
    const args = chromiumHeadlessArgs("/tmp/profile");
    expect(args).toContain("--remote-debugging-pipe");
    expect(args.some((arg) => arg.startsWith("--headless"))).toBe(true);
    expect(args).toContain("--user-data-dir=/tmp/profile");
  });

  it("finds the print host job switch in argv", () => {
    expect(findPrintHostJob(["lyceum", `${PRINT_HOST_SWITCH}=/tmp/job.json`])).toBe("/tmp/job.json");
    expect(findPrintHostJob(["lyceum", PRINT_HOST_SWITCH, "/tmp/j.json"])).toBe("/tmp/j.json");
    expect(findPrintHostJob(["lyceum", "--inspect"])).toBeNull();
  });
});
