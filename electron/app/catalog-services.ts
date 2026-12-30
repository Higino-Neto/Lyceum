import path from "node:path";
import type Database from "better-sqlite3";
import electron, { type IpcMain } from "electron";
import { registerCatalogHandlers } from "../handlers/catalog.handler";
import { createSqliteCatalogRepository } from "../infrastructure/sqlite-catalog-repository";
import { createSqliteMetadataHistory } from "../infrastructure/sqlite-metadata-history";
import { getDocumentByHash, getDocumentById, getLibraryBooks, updateDocumentFileIdentity } from "../local-database";
import { registerEpubSource } from "../services/epubStreamSource";
import { createMetadataService, type MetadataService } from "../services/metadata-service";
import { createDeviceBooks, type DeviceBooks } from "../services/device-books";
import { THUMBNAILS_DIR } from "../services/file-service";
import { createMetadataSettings, type MetadataSettingsStore } from "../services/metadata-settings";
import { registerPdfSource } from "../services/pdfSourceRegistry";
import { writeBookMetadataInWorker } from "../workers/processingClient";
import { sendToMainWindow } from "./main-window";

const FIRST_FLUSH_MS = 30_000;
const FLUSH_EVERY_MS = 5 * 60_000;

/** Every window follows the book to its new file: tabs, place, marks and notes. */
export function announceReplacedFile(from: string, to: string, filePath: string): void {
  if (from === to) return;
  if (/\.pdf$/i.test(filePath)) registerPdfSource(to, filePath);
  if (/\.epub$/i.test(filePath)) registerEpubSource(to, filePath);
  for (const window of electron.BrowserWindow.getAllWindows()) {
    if (window.isDestroyed()) continue;
    window.webContents.send("book:file-replaced", { from, to });
    window.webContents.send("notes:changed");
  }
}

export interface CatalogServices { metadata: MetadataService; settings: MetadataSettingsStore; deviceBooks: DeviceBooks }

export function registerCatalog(ipcMain: IpcMain, database: Database.Database): CatalogServices {
  const userData = electron.app.getPath("userData");
  const settings = createMetadataSettings(path.join(userData, "metadata-settings.json"), electron.safeStorage);
  const openBooks = new Map<string, Set<string>>();
  const state = createSqliteMetadataHistory(database);
  const backupFolder = path.join(userData, "metadata-backups");
  const metadata = createMetadataService({
    byHash: getDocumentByHash,
    byId: getDocumentById,
    pending: state.pending,
    save: (changes) => getLibraryBooks().save(changes),
    restore: (before) => getLibraryBooks().restoreMetadata(before),
    setFileState: state.setFileState,
    history: state.history,
    writeFile: (input) => writeBookMetadataInWorker(input),
    updateIdentity: updateDocumentFileIdentity,
    replaced: announceReplacedFile,
    isOpen: (fileHash) => [...openBooks.values()].some((hashes) => hashes.has(fileHash)),
    settings: settings.get,
    backupFolder,
  });
  const deviceBooks = createDeviceBooks({ backupFolder, thumbnailsFolder: THUMBNAILS_DIR });
  const onChanged = () => sendToMainWindow("library:updated");
  registerCatalogHandlers(ipcMain, {
    catalog: createSqliteCatalogRepository(database),
    metadata,
    deviceBooks,
    settings,
    openBooks,
    onChanged,
    showBackups: () => { void electron.shell.openPath(backupFolder); },
  });
  const flush = () => void metadata.flush().then((written) => { if (written > 0) onChanged(); }).catch((error) => {
    console.warn("[Metadata] Could not write what was waiting:", error);
  });
  setTimeout(flush, FIRST_FLUSH_MS).unref();
  setInterval(flush, FLUSH_EVERY_MS).unref();
  return { metadata, settings, deviceBooks };
}
