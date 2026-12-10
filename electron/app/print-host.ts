/**
 * Headless print host: when the binary is started with
 * `--lyceum-print-host=<job file>` (by the command line), the app prints the
 * job's HTML to PDF in an offscreen window and exits, without touching the
 * library, the single-instance lock or the user's profile.
 */
import electron from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { PrintHostJob, PrintHostResult } from "../../src/lib/lyceum/render/printHostProtocol";
import { ElectronPdfRenderer } from "../infrastructure/electron-pdf-renderer";

const { app } = electron;

function writeResult(resultPath: string | undefined, result: PrintHostResult) {
  if (!resultPath) return;
  try {
    fs.writeFileSync(resultPath, JSON.stringify(result));
  } catch {
    // The exit code still reports the outcome.
  }
}

function readJob(jobPath: string): PrintHostJob {
  const job = JSON.parse(fs.readFileSync(jobPath, "utf8")) as PrintHostJob;
  if (job?.version !== 1 || typeof job.htmlPath !== "string" || !Array.isArray(job.prints) || !Array.isArray(job.outputs)) {
    throw new Error("Invalid print job.");
  }
  if (job.prints.length !== job.outputs.length) throw new Error("Print job needs one output per print.");
  return job;
}

export function runPrintHost(jobPath: string): void {
  // A private, throwaway profile: never the user's library or caches.
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "lyceum-print-host-"));
  app.setPath("userData", profile);
  app.commandLine.appendSwitch("disable-gpu");
  app.on("window-all-closed", () => {
    // Keep running until the job finishes; exit is explicit below.
  });

  let resultPath: string | undefined;
  const finish = (code: number) => {
    fs.rmSync(profile, { recursive: true, force: true });
    app.exit(code);
  };

  app.whenReady().then(async () => {
    const job = readJob(jobPath);
    resultPath = job.resultPath;
    const session = electron.session.fromPartition("lyceum-print-host");
    if (job.offline) {
      session.webRequest.onBeforeRequest((details, callback) => {
        callback({ cancel: !/^(file|data|blob|devtools|chrome):/i.test(details.url) });
      });
    }
    const renderer = new ElectronPdfRenderer({ offscreen: true, session });
    const pdfs = await renderer.printHtml({ htmlPath: job.htmlPath, prints: job.prints });
    pdfs.forEach((pdf, index) => {
      const output = job.outputs[index]!;
      fs.mkdirSync(path.dirname(output), { recursive: true });
      fs.writeFileSync(output, pdf);
    });
    writeResult(resultPath, { ok: true, electron: process.versions.electron, chrome: process.versions.chrome });
    finish(0);
  }).catch((error: unknown) => {
    writeResult(resultPath, { ok: false, error: error instanceof Error ? error.message : String(error) });
    process.stderr.write(`[print-host] ${error instanceof Error ? error.stack || error.message : String(error)}\n`);
    finish(1);
  });
}
