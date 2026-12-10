/**
 * Reading-log entries typed by the user, queued locally (SQLite) so they can
 * be saved offline and sent to the account's reading log later. Pages are
 * always what the user entered: nothing is counted automatically.
 */
export type SessionSyncState = "pending" | "synced" | "dirty" | "deleting" | "local";

export interface ReadingSession {
  id: string;
  bookId?: string;
  bookTitle: string;
  startedAt: string;
  endedAt: string;
  /** Local calendar day (YYYY-MM-DD) the session counts for. */
  readingDate: string;
  startPage?: number;
  endPage?: number;
  pages: number;
  minutes: number;
  category?: string;
  source: "manual";
  syncState: SessionSyncState;
  remoteId?: string;
  deleted?: boolean;
  updatedAt: string;
}

export function localDate(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function makeSessionId() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? `session_${crypto.randomUUID()}` : `session_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}
