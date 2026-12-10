/**
 * Reading sessions: recorded automatically by the readers or added by hand
 * (books read outside the app). Stored locally first and synced to the
 * account's reading log when online.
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
  source: "auto" | "manual";
  syncState: SessionSyncState;
  remoteId?: string;
  deleted?: boolean;
  updatedAt: string;
}

export function localDate(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function addDays(date: Date, days: number) {
  const copy = new Date(date);
  copy.setDate(copy.getDate() + days);
  return copy;
}

export function makeSessionId() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? `session_${crypto.randomUUID()}` : `session_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

/** Normalizes minutes from active seconds: at least 1 for a kept session. */
export function minutesFromSeconds(seconds: number) {
  return Math.max(1, Math.round(seconds / 60));
}

export interface DayTotal {
  date: string;
  pages: number;
  minutes: number;
  sessions: number;
}

/** A reading entry from any source (local session or the account's log). */
export interface ReadingRecord {
  date: string;
  pages: number;
  minutes: number;
  title: string;
  bookId?: string;
}

export function visibleSessions(sessions: ReadingSession[]) {
  return sessions.filter((session) => !session.deleted);
}

export function totalsByDay(records: ReadingRecord[]): Map<string, DayTotal> {
  const days = new Map<string, DayTotal>();
  for (const record of records) {
    const day = days.get(record.date) ?? { date: record.date, pages: 0, minutes: 0, sessions: 0 };
    day.pages += record.pages;
    day.minutes += record.minutes;
    day.sessions += 1;
    days.set(record.date, day);
  }
  return days;
}

/** Consecutive reading days ending today (or yesterday, so the streak survives until tonight). */
export function currentStreak(days: Map<string, DayTotal>, today = new Date()) {
  let cursor = today;
  if (!days.has(localDate(cursor))) cursor = addDays(cursor, -1);
  let streak = 0;
  while (days.has(localDate(cursor))) {
    streak += 1;
    cursor = addDays(cursor, -1);
  }
  return streak;
}

export function longestStreak(days: Map<string, DayTotal>) {
  const dates = [...days.keys()].sort();
  let best = 0;
  let run = 0;
  let previous: string | null = null;
  for (const date of dates) {
    run = previous && localDate(addDays(new Date(`${previous}T12:00:00`), 1)) === date ? run + 1 : 1;
    best = Math.max(best, run);
    previous = date;
  }
  return best;
}

export interface PeriodSummary {
  pages: number;
  minutes: number;
  days: number;
}

export function summarize(days: Map<string, DayTotal>, from: Date, to: Date): PeriodSummary {
  const start = localDate(from);
  const end = localDate(to);
  let pages = 0;
  let minutes = 0;
  let count = 0;
  for (const day of days.values()) {
    if (day.date < start || day.date > end) continue;
    pages += day.pages;
    minutes += day.minutes;
    count += 1;
  }
  return { pages, minutes, days: count };
}

export function startOfWeek(date: Date) {
  const copy = new Date(date);
  copy.setHours(0, 0, 0, 0);
  const weekday = (copy.getDay() + 6) % 7; // Monday first
  return addDays(copy, -weekday);
}

export function startOfMonth(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

/** Heatmap cells for the last `weeks` weeks, Monday-first columns, intensity 0-4. */
export function heatmap(days: Map<string, DayTotal>, weeks: number, today = new Date()) {
  const end = addDays(startOfWeek(today), 6);
  const start = addDays(end, -(weeks * 7 - 1));
  const values: Array<{ date: string; minutes: number; pages: number; level: number; future: boolean }> = [];
  const maxMinutes = Math.max(1, ...[...days.values()].map((day) => day.minutes));
  const todayKey = localDate(today);
  for (let index = 0; index < weeks * 7; index += 1) {
    const date = localDate(addDays(start, index));
    const day = days.get(date);
    const minutes = day?.minutes ?? 0;
    const level = minutes <= 0 ? 0 : Math.min(4, Math.ceil((minutes / maxMinutes) * 4));
    values.push({ date, minutes, pages: day?.pages ?? 0, level, future: date > todayKey });
  }
  return values;
}

/** Merges local sessions with the account's reading log, without counting a synced session twice. */
export function mergeRecords(sessions: ReadingSession[], remote: Array<{ id: string; source_name: string; pages: number; reading_date: string; reading_time: number }>): ReadingRecord[] {
  const syncedIds = new Set(sessions.map((session) => session.remoteId).filter(Boolean));
  const deletedRemote = new Set(sessions.filter((session) => session.deleted && session.remoteId).map((session) => session.remoteId));
  const records: ReadingRecord[] = visibleSessions(sessions).map((session) => ({ date: session.readingDate, pages: session.pages, minutes: session.minutes, title: session.bookTitle, bookId: session.bookId }));
  for (const entry of remote) {
    if (syncedIds.has(entry.id) || deletedRemote.has(entry.id)) continue;
    records.push({ date: entry.reading_date, pages: Number(entry.pages) || 0, minutes: Number(entry.reading_time) || 0, title: entry.source_name });
  }
  return records;
}
