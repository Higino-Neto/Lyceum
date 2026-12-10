import type { MobileLibraryState } from "../types";
import { emptyMobileState } from "../storage";
import { countLibrary, LibraryRepository, META_BACKUP_PATH, META_MIGRATED_AT, type LibraryCounts } from "./libraryRepository";

/**
 * One-time move of the 1.x library (a JSON document in Preferences) into
 * SQLite. Safety rules:
 *  1. A complete backup (raw legacy JSON, vocabulary and reader data) is
 *     written first; without it nothing is migrated.
 *  2. The copy runs in one transaction and is verified by counts and ids;
 *     on any mismatch the tables are emptied and the app keeps the legacy
 *     store.
 *  3. The legacy keys are never modified, so the migration is idempotent
 *     (it reruns until it succeeds) and reversible (rollbackLibraryMigration).
 */

export interface LegacyLibrarySnapshot {
  state: MobileLibraryState;
  /** Raw stored strings by key, copied verbatim into the backup. */
  raw: Record<string, string | null>;
}

export interface MigrationEnvironment {
  repository: LibraryRepository;
  loadLegacy: () => Promise<LegacyLibrarySnapshot>;
  /** Writes the backup file and returns where it lives. Must throw on failure. */
  writeBackup: (json: string) => Promise<string>;
  /** Everything else worth keeping (vocabulary, annotations, settings). */
  collectExtras?: () => Promise<Record<string, unknown>>;
  now?: () => Date;
}

export type MigrationResult =
  | { status: "already-migrated" }
  | { status: "migrated"; counts: LibraryCounts; backupPath: string }
  | { status: "failed"; reason: string; backupPath?: string };

export const PRE3_BACKUP_FORMAT = "lyceum-mobile-pre3-backup";

export async function migrateLegacyLibrary(env: MigrationEnvironment): Promise<MigrationResult> {
  const { repository } = env;
  if (await repository.getMeta(META_MIGRATED_AT)) return { status: "already-migrated" };

  let snapshot: LegacyLibrarySnapshot;
  try {
    snapshot = await env.loadLegacy();
  } catch (error) {
    return { status: "failed", reason: `legacy-read: ${String(error)}` };
  }

  const createdAt = (env.now?.() ?? new Date()).toISOString();
  let backupPath: string;
  try {
    const extras = await env.collectExtras?.().catch((error: unknown) => ({ extrasError: String(error) })) ?? {};
    backupPath = await env.writeBackup(JSON.stringify({
      format: PRE3_BACKUP_FORMAT,
      version: 1,
      createdAt,
      raw: snapshot.raw,
      library: snapshot.state,
      extras,
    }));
  } catch (error) {
    return { status: "failed", reason: `backup: ${String(error)}` };
  }

  const expected = countLibrary(snapshot.state);
  try {
    await repository.replaceAll(snapshot.state);
    const counts = await repository.counts();
    const loaded = await repository.load();
    const expectedIds = snapshot.state.books.map((book) => book.id).sort().join("\n");
    const loadedIds = loaded.books.map((book) => book.id).sort().join("\n");
    const sameCounts = counts.books === expected.books
      && counts.folders === expected.folders
      && counts.sourceFolders === expected.sourceFolders
      && counts.collections === expected.collections;
    if (!sameCounts || expectedIds !== loadedIds) {
      await repository.replaceAll(emptyMobileState()).catch(() => undefined);
      return { status: "failed", reason: `verify: expected ${JSON.stringify(expected)}, got ${JSON.stringify(counts)}`, backupPath };
    }
    await repository.setMeta(META_BACKUP_PATH, backupPath);
    await repository.setMeta(META_MIGRATED_AT, createdAt);
    return { status: "migrated", counts, backupPath };
  } catch (error) {
    await repository.replaceAll(emptyMobileState()).catch(() => undefined);
    return { status: "failed", reason: `copy: ${String(error)}`, backupPath };
  }
}

/** Undoes the migration: SQLite is emptied and the legacy store is used again. */
export async function rollbackLibraryMigration(repository: LibraryRepository) {
  await repository.replaceAll(emptyMobileState());
  await repository.setMeta(META_MIGRATED_AT, null);
}
