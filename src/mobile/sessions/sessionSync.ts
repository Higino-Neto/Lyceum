import type { ReadingSession } from "./sessionModel";
import type { SessionRepository } from "./sessionRepository";

/**
 * Uploads local reading sessions to the account's reading log.
 *  - pending  -> created remotely (after checking the log for the same entry,
 *                so a retry after a lost response never duplicates it)
 *  - dirty    -> updated remotely
 *  - deleting -> deleted remotely, then purged locally
 *  - local    -> never uploaded (no pages: the log needs at least one page)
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
  const work = sessions.filter((session) => ["pending", "dirty", "deleting"].includes(session.syncState));
  if (!work.length) return report;
  let categories: Array<{ id: string; name: string }> | null = null;
  let remote: Awaited<ReturnType<ReadingLogApi["readings"]>> | null = null;
  const save = (session: ReadingSession, patch: Partial<ReadingSession>) => repository.put({ ...session, ...patch, updatedAt: now().toISOString() });

  for (const session of work) {
    try {
      if (session.syncState === "deleting") {
        if (session.remoteId) await api.remove(session.remoteId);
        await repository.purge(session.id);
        report.deleted += 1;
        continue;
      }
      if (session.pages < 1) {
        await save(session, { syncState: "local" });
        continue;
      }
      categories ??= await api.categories();
      const categoryId = pickCategoryId(categories, session.category);
      if (!categoryId) throw new Error("NO_CATEGORY");
      const input = { title: session.bookTitle, pages: session.pages, date: session.readingDate, minutes: session.minutes, categoryId };
      if (session.syncState === "dirty" && session.remoteId) {
        await api.update(session.remoteId, input);
        await save(session, { syncState: "synced" });
        report.updated += 1;
        continue;
      }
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
