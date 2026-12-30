import electron from "electron";
import path from "node:path";
import { getProcessingWorkerDiagnostics } from "../workers/processingClient";
import { NewerSchemaError } from "../database-migrations";
import { say } from "../main-text";

const { app, dialog } = electron;

export function logStartupEnvironment(mainDirectory: string) {
  const worker = getProcessingWorkerDiagnostics();
  console.info("[Startup] Environment", {
    platform: process.platform,
    arch: process.arch,
    release: process.getSystemVersion?.(),
    appVersion: app.getVersion(),
    packaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    appRoot: process.env.APP_ROOT,
    mainDirectory,
    insideAsar: mainDirectory.includes("app.asar"),
    worker,
  });
}

/** Main-process milestone (ms since process start), parsed by scripts/perf/bench.mjs. */
export function logPerf(name: string) {
  console.info(`[Perf] ${name} ${Math.round(performance.now())}`);
}

export function runStartupStage<T>(name: string, task: () => T): T {
  const startedAt = Date.now();
  try {
    return task();
  } finally {
    console.info(`[Startup] ${name} completed`, { durationMs: Date.now() - startedAt });
  }
}

export function runBackgroundStartupStage(name: string, task: () => unknown | Promise<unknown>) {
  const startedAt = Date.now();
  void Promise.resolve()
    .then(task)
    .then(() => console.info(`[Startup] ${name} completed`, { durationMs: Date.now() - startedAt }))
    .catch((error) => console.error(`[Startup] ${name} failed`, {
      durationMs: Date.now() - startedAt,
      error,
    }));
}

const RELEASES_URL = "https://github.com/Higino-Neto/Lyceum/releases/latest";

/**
 * A startup failure must never leave a windowless process behind: it would
 * keep the single-instance lock and swallow every later launch (including
 * "open with Lyceum" from the file manager), so the app looks dead.
 */
export function handleFatalStartupError(error: unknown) {
  console.error("[Startup] Fatal startup error", error);
  const newerDatabase = error instanceof NewerSchemaError;
  try {
    const choice = dialog.showMessageBoxSync({
      type: "error",
      title: "Lyceum",
      message: newerDatabase
        ? say("Your data was saved by a newer version of Lyceum.", "Seus dados foram salvos por uma versão mais nova do Lyceum.")
        : say("Lyceum could not start.", "O Lyceum não conseguiu iniciar."),
      detail: newerDatabase
        ? say(
          `This version (${app.getVersion()}) cannot open it. Install the latest version of Lyceum; your books and your vocabulary are intact.`,
          `Esta versão (${app.getVersion()}) não consegue abri-los. Instale a versão mais recente do Lyceum; seus livros e seu vocabulário continuam intactos.`,
        )
        : `${error instanceof Error ? error.message : String(error)}\n\n${say("The details are in", "Os detalhes ficam em")} ${path.join(app.getPath("userData"), "logs")}.`,
      buttons: newerDatabase ? [say("Get the latest version", "Baixar a versão mais recente"), say("Close", "Fechar")] : [say("Close", "Fechar")],
      defaultId: 0,
      cancelId: newerDatabase ? 1 : 0,
    });
    if (newerDatabase && choice === 0) void electron.shell.openExternal(RELEASES_URL);
  } catch (dialogError) {
    console.error("[Startup] Could not show the startup error dialog", dialogError);
  }
  // Give openExternal a moment to hand the URL over before exiting.
  setTimeout(() => app.exit(1), newerDatabase ? 1_000 : 0);
}
