import { getLibraryStore } from "../useMobileLibrary";
import { createLocalSessionRepository, createSqlSessionRepository, type SessionRepository } from "./sessionRepository";
import { makeSessionId, type ReadingSession } from "./sessionModel";
import { syncSessions, type ReadingLogApi } from "./sessionSync";

/**
 * Offline queue for manual reading-log entries: an entry that cannot reach
 * the server is stored on the phone and sent when the connection returns.
 */
let repositoryPromise: Promise<SessionRepository> | null = null;
let syncTimer: number | null = null;
let syncRunning = false;
let apiProvider: (() => Promise<ReadingLogApi | null>) | null = null;
const syncedListeners = new Set<() => void>();

function repository() {
  if (!repositoryPromise) {
    repositoryPromise = getLibraryStore().then((store) => (store.repository ? createSqlSessionRepository(store.repository.sql) : createLocalSessionRepository()));
  }
  return repositoryPromise;
}

/** Supplies the account API when signed in (null when signed out). */
export function setReadingLogApiProvider(provider: (() => Promise<ReadingLogApi | null>) | null) {
  apiProvider = provider;
  if (provider) scheduleQueueSync(1500);
}

/** Called after queued entries reached the server (to refresh lists and stats). */
export function onQueueSynced(listener: () => void) {
  syncedListeners.add(listener);
  return () => { syncedListeners.delete(listener); };
}

export function scheduleQueueSync(delayMs = 2000) {
  if (syncTimer !== null) window.clearTimeout(syncTimer);
  syncTimer = window.setTimeout(() => { syncTimer = null; void runQueueSync(); }, delayMs);
}

export async function runQueueSync() {
  if (syncRunning || !apiProvider || (typeof navigator !== "undefined" && navigator.onLine === false)) return null;
  syncRunning = true;
  try {
    const api = await apiProvider();
    if (!api) return null;
    const report = await syncSessions(await repository(), api);
    if (report.created) for (const listener of syncedListeners) listener();
    if (report.failed) scheduleQueueSync(60_000);
    return report;
  } finally {
    syncRunning = false;
  }
}

if (typeof window !== "undefined") window.addEventListener("online", () => scheduleQueueSync(2000));

/** Entries still waiting to be sent. */
export async function pendingEntries() {
  return (await (await repository()).list()).filter((entry) => entry.syncState === "pending" && !entry.deleted);
}

export async function queueReadingEntry(input: { bookId?: string; title: string; pages: number; minutes: number; date: string; category?: string }): Promise<ReadingSession> {
  const at = new Date(`${input.date}T12:00:00`).toISOString();
  const entry: ReadingSession = {
    id: makeSessionId(),
    bookId: input.bookId,
    bookTitle: input.title,
    startedAt: at,
    endedAt: at,
    readingDate: input.date,
    pages: input.pages,
    minutes: Math.max(1, input.minutes),
    category: input.category,
    source: "manual",
    syncState: "pending",
    updatedAt: new Date().toISOString(),
  };
  await (await repository()).put(entry);
  scheduleQueueSync();
  return entry;
}
