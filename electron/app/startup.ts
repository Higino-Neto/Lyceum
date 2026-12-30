import electron from "electron";
import path from "node:path";
import { getProcessingWorkerDiagnostics } from "../workers/processingClient";
import { NewerSchemaError } from "../database-migrations";
import { say } from "../main-text";
import { findPageEngine } from "../services/page-reader";
import { findNextEngine } from "../../src/lib/lyceum/conversion/nextEngine";
import { LibraryUpdateError } from "../infrastructure/database-backup";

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

/** The app opens without its engines, but reads and converts in the older way: leave a trace of why. */
export function warnAboutMissingEngines() {
  if (!findPageEngine()) console.warn("[Startup] The page engine is missing: books open in the older EPUB reader");
  if (!findNextEngine()) console.warn("[Startup] The converter engine is missing: fewer formats, older converter");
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
const ALL_RELEASES_URL = "https://github.com/Higino-Neto/Lyceum/releases";

/** The library was not updated, and nothing in it changed. Returns whether to start again. */
async function explainFailedUpdate(error: LibraryUpdateError): Promise<boolean> {
  for (;;) {
    const { response: choice } = await dialog.showMessageBox({
      type: "error",
      title: "Lyceum",
      message: say("Your library could not be updated.", "Não foi possível atualizar sua biblioteca."),
      detail: `${say(
        "Nothing was changed: your books and readings are as they were.\n\nCheck that the disk has free space and try again. Meanwhile, the previous version of Lyceum still opens your library.",
        "Nada foi alterado: seus livros e suas leituras continuam como estavam.\n\nConfira se há espaço livre no disco e tente de novo. Enquanto isso, a versão anterior do Lyceum ainda abre sua biblioteca.",
      )}\n\n${error.message}`,
      buttons: [say("Try again", "Tentar de novo"), say("Open the backup folder", "Abrir a pasta da cópia"), say("See previous versions", "Ver versões anteriores"), say("Close", "Fechar")],
      defaultId: 0,
      cancelId: 3,
      noLink: true,
    });
    if (choice === 1) void electron.shell.openPath(error.backupFolder);
    else if (choice === 2) void electron.shell.openExternal(ALL_RELEASES_URL);
    else return choice === 0;
  }
}

/**
 * A startup failure must never leave a windowless process behind: it would
 * keep the single-instance lock and swallow every later launch (including
 * "open with Lyceum" from the file manager), so the app looks dead.
 */
export function handleFatalStartupError(error: unknown) {
  console.error("[Startup] Fatal startup error", error);
  const newerDatabase = error instanceof NewerSchemaError;
  if (error instanceof LibraryUpdateError) {
    void explainFailedUpdate(error)
      .then((again) => { if (again) app.relaunch(); })
      .catch((dialogError) => console.error("[Startup] Could not show the startup error dialog", dialogError))
      .finally(() => app.exit(1));
    return;
  }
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
