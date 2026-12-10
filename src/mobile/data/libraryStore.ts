import { Capacitor } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { Preferences } from "@capacitor/preferences";
import {
  hydrateMobileState,
  LEGACY_STORAGE_KEY,
  loadMobileState,
  saveMobileState,
  STORAGE_BACKUP_KEY,
  STORAGE_KEY,
} from "../storage";
import type { MobileLibraryState } from "../types";
import { diffLibraryStatements, LibraryRepository } from "./libraryRepository";
import { migrateLegacyLibrary, type MigrationResult } from "./migration";
import { MOBILE_DB_NAME, MOBILE_DB_VERSION } from "./schema";

/**
 * Where the library lives. On Android it is the SQLite repository (migrated
 * from the 1.x Preferences document on first start); in the browser preview,
 * or if SQLite cannot be opened, the legacy JSON store keeps working so the
 * user is never locked out of their books.
 */
export interface LibraryStore {
  mode: "sqlite" | "legacy";
  initial: MobileLibraryState;
  migration?: MigrationResult;
  repository?: LibraryRepository;
  write(previous: MobileLibraryState, next: MobileLibraryState): Promise<void>;
}

function backupStamp(date = new Date()) {
  return date.toISOString().replace(/[:.]/g, "-").slice(0, 19);
}

async function writeBackupFile(json: string): Promise<string> {
  const name = `pre-3.0-${backupStamp()}.json`;
  const written: string[] = [];
  // Public Documents survives uninstalling or clearing the app; the private
  // copy works even when shared storage is unavailable.
  for (const [directory, path] of [[Directory.Documents, `Lyceum/Backups/${name}`], [Directory.Data, `backups/${name}`]] as const) {
    try {
      await Filesystem.writeFile({ path, data: json, directory, encoding: Encoding.UTF8, recursive: true });
      written.push(directory === Directory.Documents ? `Documents/${path}` : path);
    } catch (error) {
      console.warn("[mobile-db] backup copy failed", directory, error);
    }
  }
  if (!written.length) throw new Error("BACKUP_WRITE_FAILED");
  return written[0];
}

async function collectExtras(): Promise<Record<string, unknown>> {
  const localStorageDump: Record<string, string> = {};
  try {
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key && key !== STORAGE_KEY && key !== STORAGE_BACKUP_KEY) localStorageDump[key] = localStorage.getItem(key) ?? "";
    }
  } catch {
    /* no web storage */
  }
  let vocabulary: unknown = null;
  try {
    const { openLearningDatabase } = await import("../../platform/web/learningDatabase");
    const database = await openLearningDatabase();
    vocabulary = await database.load();
  } catch (error) {
    vocabulary = { error: String(error) };
  }
  return { localStorage: localStorageDump, vocabulary };
}

async function readLegacy() {
  const raw: Record<string, string | null> = {};
  for (const key of [STORAGE_KEY, STORAGE_BACKUP_KEY, LEGACY_STORAGE_KEY]) {
    raw[`preferences:${key}`] = (await Preferences.get({ key })).value;
    try {
      raw[`localStorage:${key}`] = localStorage.getItem(key);
    } catch {
      raw[`localStorage:${key}`] = null;
    }
  }
  return { state: await hydrateMobileState(), raw };
}

function legacyStore(initial: MobileLibraryState, migration?: MigrationResult): LibraryStore {
  return {
    mode: "legacy",
    initial,
    migration,
    write: (_previous, next) => saveMobileState(next),
  };
}

export async function openLibraryStore(): Promise<LibraryStore> {
  if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable("CapacitorSQLite")) {
    return legacyStore(loadMobileState());
  }
  let repository: LibraryRepository;
  try {
    const { openCapacitorSqlDriver } = await import("./capacitorSqlDriver");
    repository = await LibraryRepository.open(await openCapacitorSqlDriver(MOBILE_DB_NAME, MOBILE_DB_VERSION));
  } catch (error) {
    console.error("[mobile-db] SQLite unavailable, using the legacy store", error);
    return legacyStore(await hydrateMobileState());
  }
  const migration = await migrateLegacyLibrary({ repository, loadLegacy: readLegacy, writeBackup: writeBackupFile, collectExtras });
  if (migration.status === "failed") {
    console.error("[mobile-db] migration failed, keeping the legacy store", migration.reason);
    return legacyStore(await hydrateMobileState(), migration);
  }
  if (migration.status === "migrated") console.info("[mobile-db] library migrated", migration.counts, migration.backupPath);
  return {
    mode: "sqlite",
    initial: await repository.load(),
    migration,
    repository,
    write: (previous, next) => repository.apply(diffLibraryStatements(previous, next)),
  };
}
