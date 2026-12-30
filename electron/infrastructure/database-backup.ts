import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

const KEPT_BACKUPS = 3;
const BACKUP_NAME = /^app-v\d+-\d+\.db$/;
const createdAt = (name: string) => Number(name.match(/-(\d+)\.db$/)?.[1] ?? 0);

/** The library could not be updated. It is as it was, and the previous version still opens it. */
export class LibraryUpdateError extends Error {
  constructor(override readonly cause: unknown, readonly backupFolder: string) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.name = "LibraryUpdateError";
  }
}

/** Copies the database and checks the copy; throws, leaving no half copy behind, when it cannot. */
export function backupDatabase(database: Database.Database, folder: string): string {
  fs.mkdirSync(folder, { recursive: true });
  const version = database.pragma("user_version", { simple: true }) as number;
  let time = Date.now();
  let target = path.join(folder, `app-v${version}-${time}.db`);
  while (fs.existsSync(target)) target = path.join(folder, `app-v${version}-${++time}.db`);
  let copy: Database.Database | null = null;
  try {
    // Includes what is still in the WAL, unlike a copy of the file.
    database.prepare("VACUUM INTO ?").run(target);
    copy = new Database(target, { readonly: true, fileMustExist: true });
    const files = (db: Database.Database) => db.prepare("SELECT COUNT(*) FROM documents").pluck().get();
    if (copy.pragma("integrity_check", { simple: true }) !== "ok" || files(copy) !== files(database)) {
      throw new Error("The backup of the library is not complete");
    }
    copy.close();
  } catch (error) {
    copy?.close();
    fs.rmSync(target, { force: true });
    throw error;
  }
  prune(folder);
  return target;
}

function prune(folder: string): void {
  try {
    const old = fs.readdirSync(folder).filter((name) => BACKUP_NAME.test(name)).sort((a, b) => createdAt(b) - createdAt(a)).slice(KEPT_BACKUPS);
    for (const name of old) fs.rmSync(path.join(folder, name), { force: true });
  } catch (error) {
    // An old copy in use is no reason to stop.
    console.warn("[DB] Could not remove old backups:", error);
  }
}
