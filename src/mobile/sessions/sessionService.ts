import { useEffect, useState } from "react";
import { getLibraryStore } from "../useMobileLibrary";
import { createLocalSessionRepository, createSqlSessionRepository, type SessionRepository } from "./sessionRepository";
import { localDate, makeSessionId, minutesFromSeconds, type ReadingSession } from "./sessionModel";
import { syncSessions, type ReadingLogApi } from "./sessionSync";
import type { TrackerSnapshot } from "./sessionTracker";

/**
 * App-wide reading sessions: one repository, a change feed for the screens,
 * and a background sync that waits a little after each change so "Undo"
 * normally never reaches the network.
 */
type Listener = (sessions: ReadingSession[]) => void;

let repositoryPromise: Promise<SessionRepository> | null = null;
let cache: ReadingSession[] | null = null;
const listeners = new Set<Listener>();
let syncTimer: number | null = null;
let syncRunning = false;
let apiProvider: (() => Promise<ReadingLogApi | null>) | null = null;

function repository() {
  if (!repositoryPromise) {
    repositoryPromise = getLibraryStore().then((store) => (store.repository ? createSqlSessionRepository(store.repository.sql) : createLocalSessionRepository()));
  }
  return repositoryPromise;
}

async function refresh() {
  cache = await (await repository()).list();
  for (const listener of listeners) listener(cache);
  return cache;
}

export async function listSessions() {
  return cache ?? refresh();
}

/** Supplies the account API when signed in (null when signed out). */
export function setReadingLogApiProvider(provider: (() => Promise<ReadingLogApi | null>) | null) {
  apiProvider = provider;
  scheduleSessionSync(1500);
}

export function scheduleSessionSync(delayMs = 12_000) {
  if (syncTimer !== null) window.clearTimeout(syncTimer);
  syncTimer = window.setTimeout(() => { syncTimer = null; void runSessionSync(); }, delayMs);
}

export async function runSessionSync() {
  if (syncRunning || !apiProvider || (typeof navigator !== "undefined" && navigator.onLine === false)) return null;
  syncRunning = true;
  try {
    const api = await apiProvider();
    if (!api) return null;
    const report = await syncSessions(await repository(), api);
    if (report.created || report.updated || report.deleted) await refresh();
    if (report.failed) scheduleSessionSync(60_000);
    return report;
  } finally {
    syncRunning = false;
  }
}

if (typeof window !== "undefined") window.addEventListener("online", () => scheduleSessionSync(2000));

async function save(session: ReadingSession) {
  await (await repository()).put(session);
  await refresh();
  scheduleSessionSync();
  return session;
}

export async function recordSession(snapshot: TrackerSnapshot, book: { id?: string; title: string; category?: string }) {
  const started = new Date(snapshot.startedAt);
  return save({
    id: makeSessionId(),
    bookId: book.id,
    bookTitle: book.title,
    startedAt: started.toISOString(),
    endedAt: new Date(snapshot.endedAt).toISOString(),
    readingDate: localDate(started),
    startPage: snapshot.startPage,
    endPage: snapshot.endPage,
    pages: snapshot.pages,
    minutes: minutesFromSeconds(snapshot.activeSeconds),
    category: book.category,
    source: "auto",
    syncState: snapshot.pages >= 1 ? "pending" : "local",
    updatedAt: new Date().toISOString(),
  });
}

export async function addManualSession(input: { bookId?: string; title: string; pages: number; minutes: number; date: string; category?: string }) {
  const at = new Date(`${input.date}T12:00:00`).toISOString();
  return save({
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
    syncState: input.pages >= 1 ? "pending" : "local",
    updatedAt: new Date().toISOString(),
  });
}

export async function editSession(id: string, patch: Partial<Pick<ReadingSession, "pages" | "minutes" | "readingDate" | "category" | "bookTitle">>) {
  const current = (await listSessions()).find((session) => session.id === id);
  if (!current) return null;
  const syncState = current.remoteId ? "dirty" : patch.pages !== undefined ? (patch.pages >= 1 ? "pending" : "local") : current.syncState;
  return save({ ...current, ...patch, syncState, updatedAt: new Date().toISOString() });
}

/** Undo / delete: local-only sessions disappear now; uploaded ones are deleted remotely first. */
export async function deleteSession(id: string) {
  const current = (await listSessions()).find((session) => session.id === id);
  if (!current) return;
  if (!current.remoteId) {
    await (await repository()).purge(id);
    await refresh();
    return;
  }
  await save({ ...current, deleted: true, syncState: "deleting", updatedAt: new Date().toISOString() });
}

export function useSessions() {
  const [sessions, setSessions] = useState<ReadingSession[]>(() => cache ?? []);
  useEffect(() => {
    listeners.add(setSessions);
    void listSessions().then(setSessions);
    return () => { listeners.delete(setSessions); };
  }, []);
  return sessions;
}
