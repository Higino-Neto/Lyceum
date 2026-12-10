import { describe, expect, it, vi } from "vitest";
import { createSessionTracker, isMeaningfulSession } from "../../mobile/sessions/sessionTracker";
import { currentStreak, heatmap, longestStreak, mergeRecords, summarize, totalsByDay, type ReadingSession } from "../../mobile/sessions/sessionModel";
import { createLocalSessionRepository, createSqlSessionRepository } from "../../mobile/sessions/sessionRepository";
import { pickCategoryId, syncSessions, type ReadingLogApi } from "../../mobile/sessions/sessionSync";
import { LibraryRepository } from "../../mobile/data/libraryRepository";
import { createTestSqlDriver } from "./sqliteTestDriver";

function clock(start = 1_000_000) {
  let now = start;
  return { now: () => now, advance: (ms: number) => { now += ms; } };
}

describe("session tracker", () => {
  it("counts dwelled pages after the start page and active time", () => {
    const time = clock();
    const tracker = createSessionTracker({ startPosition: 10, now: time.now });
    for (let page = 11; page <= 33; page += 1) {
      time.advance(45_000);
      tracker.position(page);
    }
    time.advance(30_000);
    const snapshot = tracker.snapshot();
    expect(snapshot.startPage).toBe(10);
    expect(snapshot.endPage).toBe(33);
    expect(snapshot.pages).toBe(23);
    expect(snapshot.activeSeconds).toBe(23 * 45 + 30);
  });

  it("ignores pages flicked through quickly", () => {
    const time = clock();
    const tracker = createSessionTracker({ startPosition: 1, now: time.now });
    for (let page = 2; page <= 50; page += 1) {
      time.advance(300);
      tracker.position(page);
    }
    time.advance(60_000);
    tracker.position(51);
    expect(tracker.snapshot().pages).toBe(1);
  });

  it("caps idle gaps and excludes time in the background", () => {
    const time = clock();
    const tracker = createSessionTracker({ startPosition: 1, now: time.now, idleMs: 120_000 });
    time.advance(30 * 60_000); // left the phone on the table
    tracker.activity();
    expect(tracker.snapshot().activeSeconds).toBe(120);
    tracker.hidden(true);
    time.advance(10 * 60_000);
    tracker.hidden(false);
    time.advance(60_000);
    tracker.activity();
    expect(tracker.snapshot().activeSeconds).toBe(180);
  });

  it("keeps only meaningful sessions", () => {
    expect(isMeaningfulSession({ pages: 0, activeSeconds: 20 })).toBe(false);
    expect(isMeaningfulSession({ pages: 1, activeSeconds: 20 })).toBe(true);
    expect(isMeaningfulSession({ pages: 0, activeSeconds: 90 })).toBe(true);
  });
});

function session(id: string, patch: Partial<ReadingSession> = {}): ReadingSession {
  return {
    id, bookTitle: "Dom Quixote", startedAt: "2026-12-09T10:00:00.000Z", endedAt: "2026-12-09T10:20:00.000Z", readingDate: "2026-12-09",
    pages: 12, minutes: 20, source: "auto", syncState: "pending", updatedAt: "2026-12-09T10:20:00.000Z", ...patch,
  };
}

describe("session statistics", () => {
  const records = [
    { date: "2026-12-10", pages: 10, minutes: 15, title: "A" },
    { date: "2026-12-09", pages: 5, minutes: 10, title: "A" },
    { date: "2026-12-09", pages: 7, minutes: 12, title: "B" },
    { date: "2026-12-07", pages: 3, minutes: 5, title: "B" },
  ];
  const days = totalsByDay(records);
  const today = new Date(2026, 11, 10, 15);

  it("totals per day and streaks", () => {
    expect(days.get("2026-12-09")).toMatchObject({ pages: 12, minutes: 22, sessions: 2 });
    expect(currentStreak(days, today)).toBe(2);
    expect(currentStreak(days, new Date(2026, 11, 11, 9))).toBe(2);
    expect(longestStreak(days)).toBe(2);
  });

  it("summarizes periods and builds a heatmap", () => {
    expect(summarize(days, new Date(2026, 11, 8), today)).toEqual({ pages: 22, minutes: 37, days: 2 });
    const cells = heatmap(days, 4, today);
    expect(cells).toHaveLength(28);
    expect(cells.find((cell) => cell.date === "2026-12-09")?.level).toBe(4);
    expect(cells.find((cell) => cell.date === "2026-12-13")?.future).toBe(true);
  });

  it("does not count a synced session twice", () => {
    const merged = mergeRecords([session("s1", { remoteId: "r1", syncState: "synced" })], [
      { id: "r1", source_name: "Dom Quixote", pages: 12, reading_date: "2026-12-09", reading_time: 20 },
      { id: "r2", source_name: "Livro físico", pages: 30, reading_date: "2026-12-08", reading_time: 40 },
    ]);
    expect(merged).toHaveLength(2);
  });
});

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
  it("creates, updates and deletes remotely", async () => {
    const storage = new Map<string, string>();
    const repo = createLocalSessionRepository({ getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => { storage.set(key, value); } });
    await repo.put(session("new"));
    await repo.put(session("edited", { remoteId: "r9", syncState: "dirty" }));
    await repo.put(session("gone", { remoteId: "r8", syncState: "deleting", deleted: true }));
    await repo.put(session("timeonly", { pages: 0 }));
    const api = fakeApi();
    const report = await syncSessions(repo, api);
    expect(report).toEqual({ created: 1, updated: 1, deleted: 1, failed: 0 });
    expect(api.calls).toEqual(expect.arrayContaining(["create:Dom Quixote:c-geral", "update:r9", "remove:r8"]));
    const after = await repo.list();
    expect(after.find((item) => item.id === "new")).toMatchObject({ syncState: "synced", remoteId: "r1" });
    expect(after.find((item) => item.id === "gone")).toBeUndefined();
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
