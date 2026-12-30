import type { IpcMain } from "electron";
import type { LearningDocumentLexicon, StatsRepository } from "../infrastructure/sqlite-stats-repository";

export interface StatsHandlerDependencies {
  repository: StatsRepository;
  /** Lexicons of analysed learning documents (for per-book coverage). */
  learningDocuments(): LearningDocumentLexicon[];
}

export function registerStatsHandlers(ipcMain: IpcMain, dependencies: StatsHandlerDependencies) {
  ipcMain.handle("stats:library-summary", () => dependencies.repository.librarySummary());
}
