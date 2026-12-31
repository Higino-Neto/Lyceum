/** Packaged-build smoke test (CI): native modules, SQLite and the processing worker load. */
import path from "node:path";
import { initDatabase } from "../local-database";
import { checkProcessingWorkers, disposeProcessingWorkers, inspectBookFile } from "../workers/processingClient";
import fs from "fs";
import { PDFDocument } from "pdf-lib";
import electron from "electron";
import { createRequire } from "node:module";
import { runStartupStage } from "./startup";
import { ensureLibraryFolder } from "../services/file-service";
import { renderPdfPageToPng } from "../../src/lib/lyceum/pdf/pageRenderer";
import { findPageEngine } from "../services/page-reader";
import { findNextEngine } from "../../src/lib/lyceum/conversion/nextEngine";

const { app } = electron;
const require = createRequire(import.meta.url);

export async function runPackagedSmokeTest() {
  const reportPath = process.env.LYCEUM_SMOKE_TEST_REPORT;
  const smokeStageTimeoutMs = 20_000;
  const report: Record<string, unknown> = {
    platform: process.platform,
    arch: process.arch,
    osVersion: process.getSystemVersion?.(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    appVersion: app.getVersion(),
  };

  const writeReport = () => {
    if (reportPath) fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
  };

  const runSmokeStage = async <T>(name: string, task: () => Promise<T> | T): Promise<T> => {
    report.stage = name;
    writeReport();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        Promise.resolve().then(task),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(new Error(`Smoke test stage timed out after ${smokeStageTimeoutMs} ms: ${name}`)), smokeStageTimeoutMs);
        }),
      ]);
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  };

  try {
    await runSmokeStage("SQLite", () => runStartupStage("SQLite smoke test", () => initDatabase()));
    await runSmokeStage("library directory", () => runStartupStage("library directory smoke test", () => ensureLibraryFolder()));

    type SmokeSharp = ((input: {
      create: { width: number; height: number; channels: 4; background: string };
    }) => { png(): { toBuffer(): Promise<Buffer> } }) & { versions?: Record<string, string> };
    const sharp = require("sharp") as SmokeSharp;
    await runSmokeStage("sharp", () => sharp({
      create: { width: 1, height: 1, channels: 4, background: "#000000" },
    }).png().toBuffer());
    report.sharp = sharp.versions?.sharp ?? "loaded";

    await runSmokeStage("canvas", async () => {
      const canvas = await import("@napi-rs/canvas");
      canvas.createCanvas(1, 1).getContext("2d").fillRect(0, 0, 1, 1);
    });
    report.canvas = "loaded";

    // Without them the app falls back, silently, to its older reader and converter.
    // Windows Legacy does not carry them.
    if (Number(process.versions.electron.split(".")[0]) > 22) {
      await runSmokeStage("engines", () => {
        const converter = findNextEngine();
        if (!converter) throw new Error("The converter engine is not in the package");
        if (!findPageEngine()) throw new Error("The page engine is not in the package");
        const { formats } = require(path.join(converter, "lyceum_wasm.cjs")) as { formats(): string };
        report.convertsFrom = (JSON.parse(formats()) as { read: string[] }).read.length;
      });
    }

    await runSmokeStage("processing worker health check", () => checkProcessingWorkers());
    const smokePdfPath = path.join(app.getPath("userData"), "compatibility-smoke.pdf");
    const smokePdf = await PDFDocument.create();
    smokePdf.addPage([72, 72]);
    fs.writeFileSync(smokePdfPath, await smokePdf.save());
    try {
      const inspection = await runSmokeStage("processing worker PDF inspection", () => inspectBookFile({
        filePath: smokePdfPath,
        fileType: "pdf",
        includeMetadata: true,
      }));
      const page = await runSmokeStage("PDF page rendering", () => renderPdfPageToPng(smokePdfPath, 1));
      if (page.pageCount !== 1 || page.data.length === 0) throw new Error("The page of the smoke document was not drawn");
      if (inspection.numPages !== 1) {
        throw new Error(`PDF worker returned ${inspection.numPages} pages for the one-page smoke document`);
      }
    } finally {
      fs.rmSync(smokePdfPath, { force: true });
    }
    report.processingWorker = "ready (PDF parsed)";
    report.ok = true;
    delete report.stage;
    console.info("[SmokeTest] PASS", report);
    writeReport();
    disposeProcessingWorkers();
    app.exit(0);
  } catch (error) {
    report.ok = false;
    report.error = error instanceof Error ? error.stack ?? error.message : String(error);
    console.error("[SmokeTest] FAIL", report);
    writeReport();
    disposeProcessingWorkers();
    app.exit(1);
  }
}
