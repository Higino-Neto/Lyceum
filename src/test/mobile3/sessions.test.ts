import { describe, expect, it, vi } from "vitest";
import type { ReadingSession } from "../../mobile/sessions/sessionModel";
import { createLocalSessionRepository, createSqlSessionRepository } from "../../mobile/sessions/sessionRepository";
import { pickCategoryId, syncSessions, type ReadingLogApi } from "../../mobile/sessions/sessionSync";
import { LibraryRepository } from "../../mobile/data/libraryRepository";
import { createTestSqlDriver } from "./sqliteTestDriver";

function session(id: string, patch: Partial<ReadingSession> = {}): ReadingSession {
  return {
    id, bookTitle: "Dom Quixote", startedAt: "2026-12-09T10:00:00.000Z", endedAt: "2026-12-09T10:20:00.000Z", readingDate: "2026-12-09",
    pages: 12, minutes: 20, source: "manual", syncState: "pending", updatedAt: "2026-12-09T10:20:00.000Z", ...patch,
  };
}

function fakeApi(existing: Array<{ id: string; source_name: string; pages: number; reading_date: string; reading_time: number }> = []): ReadingLogApi & { calls: string[] } {
  const calls: string[] = [];
  let counter = 0;
  return {
    calls,
    categories: async () => [{ id: "c-tech", name: "Tecnologia" }, { id: "c-geral", name: "Geral" }],
    readings: async () => existing,
    create: async (input) => { calls.push(`create:${input.title}:${input.categoryId}`); counter += 1; return `r${counter}`; },
    update: async (id) => { calls.push(`update:${id}`); },
    remove: async (id) => { calls.push(`remove:${id}`); },
  };
}

describe("session sync", () => {
  it("sends typed entries and never edits or deletes the account's log", async () => {
    const storage = new Map<string, string>();
    const repo = createLocalSessionRepository({ getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => { storage.set(key, value); } });
    await repo.put(session("new"));
    await repo.put(session("edited", { remoteId: "r9", syncState: "dirty" }));
    await repo.put(session("gone", { remoteId: "r8", syncState: "deleting", deleted: true }));
    await repo.put(session("tracked", { source: "auto" as "manual", pages: 900 }));
    await repo.put(session("timeonly", { pages: 0 }));
    const api = fakeApi();
    const report = await syncSessions(repo, api);
    expect(report).toEqual({ created: 1, updated: 0, deleted: 0, failed: 0 });
    expect(api.calls).toEqual(["create:Dom Quixote:c-geral"]);
    const after = await repo.list();
    expect(after.find((item) => item.id === "new")).toMatchObject({ syncState: "synced", remoteId: "r1" });
    // Old tracker leftovers vanish from the phone only.
    expect(after.map((item) => item.id).sort()).toEqual(["new", "timeonly"]);
    expect(after.find((item) => item.id === "timeonly")?.syncState).toBe("local");
  });

  it("adopts an existing remote entry instead of duplicating it", async () => {
    const repo = createSqlSessionRepository((await LibraryRepository.open(createTestSqlDriver())).sql);
    await repo.put(session("retry"));
    const api = fakeApi([{ id: "r-old", source_name: "Dom Quixote", pages: 12, reading_date: "2026-12-09", reading_time: 20 }]);
    await syncSessions(repo, api);
    expect(api.calls).toEqual([]);
    expect((await repo.list())[0]).toMatchObject({ remoteId: "r-old", syncState: "synced" });
  });

  it("keeps the session pending when the network fails", async () => {
    const repo = createSqlSessionRepository((await LibraryRepository.open(createTestSqlDriver())).sql);
    await repo.put(session("offline"));
    const api = { ...fakeApi(), create: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")) };
    const report = await syncSessions(repo, api);
    expect(report.failed).toBe(1);
    expect((await repo.list())[0].syncState).toBe("pending");
  });

  it("prefers the book's category and falls back to a general one", () => {
    const categories = [{ id: "a", name: "Ficção" }, { id: "b", name: "Geral" }];
    expect(pickCategoryId(categories, "ficção")).toBe("a");
    expect(pickCategoryId(categories, "Inexistente")).toBe("b");
    expect(pickCategoryId(categories)).toBe("b");
    expect(pickCategoryId([])).toBeNull();
  });
});
