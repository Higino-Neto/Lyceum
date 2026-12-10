import { describe, expect, it, vi } from "vitest";
import { diffLibraryStatements, LibraryRepository, META_MIGRATED_AT } from "../../mobile/data/libraryRepository";
import { migrateLegacyLibrary, PRE3_BACKUP_FORMAT, rollbackLibraryMigration } from "../../mobile/data/migration";
import { createLibraryPersister } from "../../mobile/data/persistence";
import { emptyMobileState, migrateMobileState } from "../../mobile/storage";
import type { MobileBook, MobileLibraryState } from "../../mobile/types";
import { createTestSqlDriver } from "./sqliteTestDriver";

function book(id: string, patch: Partial<MobileBook> = {}): MobileBook {
  return {
    id, title: `Book ${id}`, fileName: `${id}.pdf`, fileType: "pdf", importedAt: "2026-01-01T00:00:00.000Z",
    currentPage: 1, totalPages: 10, category: "Geral", isFavorite: false, storagePath: `lyceum-books/root/${id}.pdf`, ...patch,
  };
}

function library(count: number): MobileLibraryState {
  return migrateMobileState({
    ...emptyMobileState(),
    books: Array.from({ length: count }, (_, index) => book(`b${index}`)),
    folders: [{ id: "f1", name: "Física", createdAt: "2026-01-01" }],
    sourceFolders: [{ id: "s1", name: "Download", createdAt: "2026-01-01", lastImportedAt: "2026-01-01", lastFileCount: 3 }],
    collections: [{ id: "c1", name: "Favoritos", bookIds: ["b1"], updatedAt: "2026-01-01" }],
  });
}

describe("mobile library repository", () => {
  it("writes only the records that changed", () => {
    const before = library(3);
    const after = { ...before, books: before.books.map((item) => item.id === "b1" ? { ...item, currentPage: 5 } : item) };
    const statements = diffLibraryStatements(before, after);
    expect(statements).toHaveLength(1);
    expect(statements[0].params?.[0]).toBe("b1");
  });

  it("deletes removed records and stores metadata changes", () => {
    const before = library(3);
    const after = { ...before, books: before.books.slice(1), selectedBookId: "b2" };
    const statements = diffLibraryStatements(before, after);
    expect(statements.some((statement) => statement.sql.startsWith("DELETE FROM books") && statement.params?.[0] === "b0")).toBe(true);
    expect(statements.some((statement) => statement.sql.includes("INTO meta"))).toBe(true);
  });

  it("round-trips a library through SQLite", async () => {
    const repository = await LibraryRepository.open(createTestSqlDriver());
    const state = library(5);
    await repository.replaceAll(state);
    const loaded = await repository.load();
    expect(loaded.books.map((item) => item.id).sort()).toEqual(state.books.map((item) => item.id).sort());
    expect(loaded.folders[0].name).toBe("Física");
    expect(loaded.collections?.[0].bookIds).toEqual(["b1"]);
    expect(await repository.counts()).toEqual({ books: 5, folders: 1, sourceFolders: 1, collections: 1 });
  });

  it("applies incremental diffs", async () => {
    const repository = await LibraryRepository.open(createTestSqlDriver());
    const state = library(2);
    await repository.replaceAll(state);
    const next = { ...state, books: [...state.books.map((item) => item.id === "b0" ? { ...item, currentPage: 7 } : item), book("b9")] };
    await repository.apply(diffLibraryStatements(state, next));
    const loaded = await repository.load();
    expect(loaded.books).toHaveLength(3);
    expect(loaded.books.find((item) => item.id === "b0")?.currentPage).toBe(7);
  });
});

describe("legacy library migration", () => {
  const legacy = library(4);
  const raw = { "preferences:lyceum_mobile_library_state": JSON.stringify(legacy) };

  it("backs up first, copies, verifies and marks the migration", async () => {
    const repository = await LibraryRepository.open(createTestSqlDriver());
    const backups: string[] = [];
    const result = await migrateLegacyLibrary({
      repository,
      loadLegacy: async () => ({ state: legacy, raw }),
      writeBackup: async (json) => { backups.push(json); return "Documents/Lyceum/Backups/x.json"; },
      collectExtras: async () => ({ vocabulary: { knowledge: [{ lemma: "maison" }] } }),
    });
    expect(result).toMatchObject({ status: "migrated", counts: { books: 4 } });
    const backup = JSON.parse(backups[0]);
    expect(backup.format).toBe(PRE3_BACKUP_FORMAT);
    expect(backup.raw).toEqual(raw);
    expect(backup.extras.vocabulary.knowledge[0].lemma).toBe("maison");
    expect(await repository.getMeta(META_MIGRATED_AT)).toBeTruthy();
  });

  it("is idempotent", async () => {
    const repository = await LibraryRepository.open(createTestSqlDriver());
    const env = { repository, loadLegacy: async () => ({ state: legacy, raw }), writeBackup: async () => "b.json" };
    await migrateLegacyLibrary(env);
    const loadLegacy = vi.fn(env.loadLegacy);
    expect(await migrateLegacyLibrary({ ...env, loadLegacy })).toEqual({ status: "already-migrated" });
    expect(loadLegacy).not.toHaveBeenCalled();
    expect((await repository.counts()).books).toBe(4);
  });

  it("does not migrate when the backup cannot be written", async () => {
    const repository = await LibraryRepository.open(createTestSqlDriver());
    const result = await migrateLegacyLibrary({
      repository,
      loadLegacy: async () => ({ state: legacy, raw }),
      writeBackup: async () => { throw new Error("disk full"); },
    });
    expect(result.status).toBe("failed");
    expect((await repository.counts()).books).toBe(0);
    expect(await repository.getMeta(META_MIGRATED_AT)).toBeNull();
  });

  it("leaves SQLite empty when the copy fails, so the next start retries", async () => {
    let fail = true;
    const repository = await LibraryRepository.open(createTestSqlDriver({ failOn: (sql) => fail && sql.includes("INTO books") }));
    const env = { repository, loadLegacy: async () => ({ state: legacy, raw }), writeBackup: async () => "b.json" };
    expect((await migrateLegacyLibrary(env)).status).toBe("failed");
    expect(await repository.getMeta(META_MIGRATED_AT)).toBeNull();
    fail = false;
    expect((await migrateLegacyLibrary(env)).status).toBe("migrated");
  });

  it("can be rolled back", async () => {
    const repository = await LibraryRepository.open(createTestSqlDriver());
    await migrateLegacyLibrary({ repository, loadLegacy: async () => ({ state: legacy, raw }), writeBackup: async () => "b.json" });
    await rollbackLibraryMigration(repository);
    expect(await repository.getMeta(META_MIGRATED_AT)).toBeNull();
    expect((await repository.counts()).books).toBe(0);
  });
});

describe("debounced library persister", () => {
  it("coalesces bursts into one write and flushes on demand", async () => {
    vi.useFakeTimers();
    const initial = library(1);
    const write = vi.fn(async (_previous: MobileLibraryState, _next: MobileLibraryState) => undefined);
    const persister = createLibraryPersister({ initial, write, delayMs: 500 });
    let state = initial;
    for (let page = 2; page < 30; page += 1) {
      state = { ...state, books: state.books.map((item) => ({ ...item, currentPage: page })) };
      persister.schedule(state);
    }
    expect(write).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(600);
    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.calls[0][1]).toBe(state);
    const last = { ...state, selectedBookId: "b0" };
    persister.schedule(last);
    await persister.flush();
    expect(write).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it("retries with the full difference after a failed write", async () => {
    const initial = library(1);
    const write = vi.fn().mockRejectedValueOnce(new Error("busy")).mockResolvedValue(undefined);
    const onError = vi.fn();
    const persister = createLibraryPersister({ initial, write, delayMs: 0, onError });
    const next = { ...initial, selectedBookId: "b0" };
    persister.schedule(next);
    await persister.flush();
    expect(onError).toHaveBeenCalled();
    persister.schedule(next);
    await persister.flush();
    expect(write).toHaveBeenLastCalledWith(initial, next);
  });
});
