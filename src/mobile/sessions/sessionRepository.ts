import type { SqlDriver } from "../data/sqlDriver";
import type { ReadingSession } from "./sessionModel";

export interface SessionRepository {
  list(): Promise<ReadingSession[]>;
  put(session: ReadingSession): Promise<void>;
  /** Removes the row for good (after the server confirmed a delete). */
  purge(id: string): Promise<void>;
}

export function createSqlSessionRepository(driver: SqlDriver): SessionRepository {
  return {
    async list() {
      const rows = await driver.query<{ data: string }>("SELECT data FROM sessions ORDER BY started_at DESC");
      const sessions: ReadingSession[] = [];
      for (const row of rows) {
        try {
          sessions.push(JSON.parse(row.data) as ReadingSession);
        } catch {
          /* skip unreadable row */
        }
      }
      return sessions;
    },
    async put(session) {
      await driver.transaction([{
        sql: `INSERT OR REPLACE INTO sessions (id, book_id, started_at, ended_at, reading_date, pages, active_seconds, sync_state, remote_id, deleted, data)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [
          session.id, session.bookId ?? null, session.startedAt, session.endedAt, session.readingDate,
          session.pages, session.minutes * 60, session.syncState, session.remoteId ?? null, session.deleted ? 1 : 0, JSON.stringify(session),
        ],
      }]);
    },
    async purge(id) {
      await driver.transaction([{ sql: "DELETE FROM sessions WHERE id = ?", params: [id] }]);
    },
  };
}

const STORAGE_KEY = "lyceum-mobile-sessions";

/** Browser preview / fallback store. */
export function createLocalSessionRepository(storage: Pick<Storage, "getItem" | "setItem"> = localStorage): SessionRepository {
  const read = (): ReadingSession[] => {
    try {
      const value = JSON.parse(storage.getItem(STORAGE_KEY) || "[]");
      return Array.isArray(value) ? value : [];
    } catch {
      return [];
    }
  };
  const write = (sessions: ReadingSession[]) => storage.setItem(STORAGE_KEY, JSON.stringify(sessions));
  return {
    async list() {
      return read().sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    },
    async put(session) {
      write([...read().filter((item) => item.id !== session.id), session]);
    },
    async purge(id) {
      write(read().filter((item) => item.id !== id));
    },
  };
}
