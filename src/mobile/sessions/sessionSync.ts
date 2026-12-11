import type { ReadingSession } from "./sessionModel";
import type { SessionRepository } from "./sessionRepository";

/**
 * Uploads local reading sessions to the account's reading log.
 *  - pending  -> created remotely (after checking the log for the same entry,
 *                so a retry after a lost response never duplicates it)
 *  - local    -> never uploaded (no pages: the log needs at least one page)
 * Only entries the user typed are ever sent, and this queue never edits or
 * deletes anything in the account's log. Rows left on the phone by the old
 * automatic tracker (source "auto", or edit/delete states) are dropped on the
 * phone without touching the server.
 * Failures leave the state untouched; the next run retries.
 */
export interface ReadingLogApi {
  categories(): Promise<Array<{ id: string; name: string }>>;
  readings(): Promise<Array<{ id: string; source_name: string; pages: number; reading_date: string; reading_time: number }>>;
  create(input: { title: string; pages: number; date: string; minutes: number; categoryId: string }): Promise<string>;
  update(id: string, input: { title: string; pages: number; date: string; minutes: number; categoryId?: string | null }): Promise<void>;
  remove(id: string): Promise<void>;
}

export interface SyncReport {
  created: number;
  updated: number;
  deleted: number;
  failed: number;
}

const DEFAULT_CATEGORY_NAMES = ["geral", "general", "general reading", "outros", "other"];

export function pickCategoryId(categories: Array<{ id: string; name: string }>, preferred?: string) {
  const normalized = (value: string) => value.trim().toLocaleLowerCase();
  if (preferred) {
    const match = categories.find((category) => normalized(category.name) === normalized(preferred));
    if (match) return match.id;
  }
  return categories.find((category) => DEFAULT_CATEGORY_NAMES.includes(normalized(category.name)))?.id ?? categories[0]?.id ?? null;
}

export async function syncSessions(repository: SessionRepository, api: ReadingLogApi, now = () => new Date()): Promise<SyncReport> {
  const report: SyncReport = { created: 0, updated: 0, deleted: 0, failed: 0 };
  const sessions = await repository.list();
  // Leftovers from the removed automatic tracker: delete them on the phone only.
  for (const session of sessions) {
    const typed = (session as { source?: string }).source === "manual";
    if (!typed || session.syncState === "deleting" || session.syncState === "dirty") await repository.purge(session.id);
  }
  const work = sessions.filter((session) => (session as { source?: string }).source === "manual" && session.syncState === "pending");
  if (!work.length) return report;
  let categories: Array<{ id: string; name: string }> | null = null;
  let remote: Awaited<ReturnType<ReadingLogApi["readings"]>> | null = null;
  const save = (session: ReadingSession, patch: Partial<ReadingSession>) => repository.put({ ...session, ...patch, updatedAt: now().toISOString() });

  for (const session of work) {
    try {
      if (session.pages < 1) {
        await save(session, { syncState: "local" });
        continue;
      }
      categories ??= await api.categories();
      const categoryId = pickCategoryId(categories, session.category);
      if (!categoryId) throw new Error("NO_CATEGORY");
      const input = { title: session.bookTitle, pages: session.pages, date: session.readingDate, minutes: session.minutes, categoryId };
      remote ??= await api.readings();
      const claimed = new Set(sessions.map((item) => item.remoteId).filter(Boolean));
      const existing = remote.find((entry) => !claimed.has(entry.id)
        && entry.reading_date === input.date
        && entry.source_name === input.title
        && Number(entry.pages) === input.pages
        && Number(entry.reading_time) === input.minutes);
      const remoteId = existing?.id ?? await api.create(input);
      session.remoteId = remoteId;
      await save(session, { syncState: "synced", remoteId });
      report.created += 1;
    } catch (error) {
      console.warn("[sessions] sync failed", session.id, error);
      report.failed += 1;
    }
  }
  return report;
}
