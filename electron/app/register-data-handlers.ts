import electron, { type IpcMain } from "electron";
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import {
  getAllDocumentCategories,
  getCategoryRepository,
  getDocumentMetadataRepository,
  getDocumentsForBackup,
} from "../local-database";
import { registerBackupHandlers } from "../handlers/backup.handler";
import { registerCatalog } from "./catalog-services";
import { registerBookHandlers } from "../handlers/books.handler";
import { registerCategoryHandlers } from "../handlers/categories.handler";
import { registerDictionaryHandlers } from "../handlers/dictionary.handler";
import { registerDiagnosticsHandlers } from "../handlers/diagnostics.handler";
import { registerLanguageLearningHandlers } from "../handlers/language-learning.handler";
import { registerLibraryHandlers } from "../handlers/library.handler";
import { registerNotesHandlers } from "../handlers/notes.handler";
import { registerPerformanceHandlers } from "../handlers/performance.handler";
import { registerPlatformHandlers } from "../handlers/platform.handler";
import { registerStatsHandlers } from "../handlers/stats.handler";
import { createSqliteLanguageLearningRepository } from "../infrastructure/sqlite-language-learning-repository";
import { createSqliteNotesRepository } from "../infrastructure/sqlite-notes-repository";
import { createSqliteStatsRepository } from "../infrastructure/sqlite-stats-repository";
import type { AppLogger } from "../services/app-logger";
import {
  createLearningBackupService,
  isLearningBackup,
  type LearningBackupService,
} from "../services/language-learning-backup";
import { createLanguageLearningService, translateWithMyMemory } from "../services/language-learning-service";
import { translateWithGoogle } from "../../src/features/language-learning/googleTranslate";
import { findMarkFiles, readKindleMarks } from "../services/kindle-marks";
import { createLearningIndexReader } from "../services/learning-index-reader";
import { openPathDetached } from "../services/open-path";
import type { CategoryRepository } from "../../src/core/library/category";
import {
  getMainWindow,
  sendToMainWindow,
  showOpenDialogForMainWindow,
  showSaveDialogForMainWindow,
} from "./main-window";
import { say } from "../main-text";

const { app, BrowserWindow } = electron;

export interface DataServices {
  categories: CategoryRepository;
  /** Flushed on quit so a vocabulary change made just before closing is kept. */
  learningBackups: LearningBackupService;
}

/** Handlers that read or write the SQLite database; registered once it is open. */
export function registerDataHandlers(ipcMain: IpcMain, database: Database.Database, logger: AppLogger): DataServices {
  const categories = getCategoryRepository();
  registerBackupHandlers(ipcMain, categories, {
    listDocuments: getDocumentsForBackup,
    listDocumentCategories: getAllDocumentCategories,
  });
  registerCategoryHandlers(ipcMain, categories);
  registerDictionaryHandlers(ipcMain, getMainWindow);
  registerNotes(ipcMain, database);
  const learningBackups = registerLanguageLearning(ipcMain, database);
  registerPlatformHandlers(ipcMain);
  registerPerformanceHandlers(ipcMain);
  registerDiagnosticsHandlers(ipcMain, logger);
  registerBookHandlers(getDocumentMetadataRepository(), registerCatalog(ipcMain, database));
  registerLibraryHandlers();
  return { categories, learningBackups };
}

function registerNotes(ipcMain: IpcMain, database: Database.Database) {
  registerNotesHandlers(ipcMain, {
    repository: createSqliteNotesRepository(database),
    onChanged: () => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) window.webContents.send("notes:changed");
      }
    },
    async readKindleMarks() {
      let files = await findMarkFiles();
      if (files.length === 0) {
        const chosen = await showOpenDialogForMainWindow({
          properties: ["openFile", "multiSelections"],
          filters: [{ name: "My Clippings.txt, vocab.db", extensions: ["txt", "db"] }],
        });
        files = chosen.canceled ? [] : chosen.filePaths;
      }
      return files.length > 0 ? readKindleMarks(files) : null;
    },
    async saveTextFile(defaultName, content) {
      const options = { defaultPath: defaultName, filters: [{ name: "Markdown", extensions: ["md"] }] };
      const result = await showSaveDialogForMainWindow(options);
      if (result.canceled || !result.filePath) return null;
      await fs.promises.writeFile(result.filePath, content, "utf8");
      return result.filePath;
    },
  });
}

/** Vocabulary, its backups and the dashboard stats that read from it. */
function registerLanguageLearning(ipcMain: IpcMain, database: Database.Database): LearningBackupService {
  const learningRoot = path.join(app.getPath("userData"), "language-learning");
  const languageLearning = createLanguageLearningService({
    cacheRoot: learningRoot,
    emitProgress: (payload) => sendToMainWindow("language-learning:progress", payload),
  });
  const repository = createSqliteLanguageLearningRepository(database);
  const statsRepository = createSqliteStatsRepository(database);
  const learningIndexes = createLearningIndexReader(learningRoot);
  registerStatsHandlers(ipcMain, {
    repository: statsRepository,
    learningDocuments: () => learningIndexes.list(),
  });

  // Extra backup folder chosen by the user (a synced/cloud or external folder),
  // persisted next to the backups so it survives app restarts.
  const backupSettingsPath = path.join(learningRoot, "backup-settings.json");
  const readMirror = (): string | null => {
    try {
      const value = JSON.parse(fs.readFileSync(backupSettingsPath, "utf8"))?.mirrorDirectory;
      return typeof value === "string" && value.trim() ? value : null;
    } catch {
      return null;
    }
  };
  const writeMirror = (mirrorDirectory: string | null) => {
    fs.mkdirSync(path.dirname(backupSettingsPath), { recursive: true });
    fs.writeFileSync(backupSettingsPath, JSON.stringify({ mirrorDirectory }, null, 2), "utf8");
  };
  const backups = createLearningBackupService({
    repository,
    directory: path.join(learningRoot, "backups"),
    mirrorDirectory: readMirror,
  });

  registerLanguageLearningHandlers(ipcMain, {
    repository,
    openDocument: (input) => languageLearning.openDocument(input),
    translateOnline: (text, source, target) => translateWithMyMemory(text, source, target),
    translateGoogle: (text, source, target, uiLanguage) => translateWithGoogle(text, source, target, fetch, uiLanguage),
    onUserDataChanged: (userId) => {
      backups.schedule(userId);
      // Feeds the dashboard's vocabulary curve; additive and best-effort.
      try {
        statsRepository.snapshotKnowledge(userId);
      } catch (error) {
        console.warn("[stats] knowledge snapshot failed", error);
      }
    },
    backups: {
      async exportToFile(userId) {
        const result = await showSaveDialogForMainWindow({
          defaultPath: `lyceum-vocabulary-${new Date().toISOString().slice(0, 10)}.json`,
          filters: [{ name: "JSON", extensions: ["json"] }],
        });
        if (result.canceled || !result.filePath) return null;
        await fs.promises.writeFile(result.filePath, JSON.stringify(repository.exportUserData(userId), null, 2), "utf8");
        return result.filePath;
      },
      async importFromFile(userId) {
        const result = await showOpenDialogForMainWindow({
          properties: ["openFile"],
          defaultPath: backups.directoryFor(userId),
          filters: [{ name: "JSON", extensions: ["json"] }],
        });
        const file = result.filePaths[0];
        if (result.canceled || !file) return null;
        const parsed: unknown = JSON.parse(await fs.promises.readFile(file, "utf8"));
        if (!isLearningBackup(parsed)) throw new Error("INVALID_BACKUP");
        backups.writeBackup(userId);
        return repository.importUserData(userId, parsed);
      },
      async openFolder(userId) {
        const directory = backups.directoryFor(userId);
        await fs.promises.mkdir(directory, { recursive: true });
        await openPathDetached(directory);
      },
      status: (userId) => backups.status(userId),
      async chooseMirror(userId) {
        const result = await showOpenDialogForMainWindow({
          title: say("Extra folder for the vocabulary backup", "Pasta extra para o backup do vocabulário"),
          properties: ["openDirectory", "createDirectory"],
          defaultPath: readMirror() || app.getPath("documents"),
        });
        const folder = result.filePaths[0];
        if (result.canceled || !folder) return null;
        writeMirror(folder);
        // Copy right away so the new folder is never empty.
        backups.writeBackup(userId);
        return backups.status(userId);
      },
      clearMirror(userId) {
        writeMirror(null);
        return backups.status(userId);
      },
    },
  });
  return backups;
}
