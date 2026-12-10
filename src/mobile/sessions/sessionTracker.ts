/**
 * Measures a reading session automatically, the same way for every reader.
 *
 * - Active time accrues between interactions/page changes; a gap longer than
 *   `idleMs` counts only up to `idleMs` (the reader stopped reading), and time
 *   with the screen off or the app in the background never counts.
 * - Pages read are the distinct pages (or virtual pages for reflowable books)
 *   the reader stayed on for at least `dwellMs`, excluding the page where the
 *   session started. Flicking through a book does not count.
 */
export interface TrackerOptions {
  startPosition: number;
  now?: () => number;
  idleMs?: number;
  dwellMs?: number;
}

export interface TrackerSnapshot {
  startedAt: number;
  endedAt: number;
  startPage: number;
  endPage: number;
  pages: number;
  activeSeconds: number;
}

export interface SessionTracker {
  /** Any user interaction (tap, scroll, key). */
  activity(): void;
  /** The visible page (PDF page number, or virtual page for EPUB/TXT). */
  position(page: number): void;
  /** Screen off / app hidden (true) or visible again (false). */
  hidden(isHidden: boolean): void;
  snapshot(): TrackerSnapshot;
}

export const DEFAULT_IDLE_MS = 2 * 60 * 1000;
export const DEFAULT_DWELL_MS = 4000;

export function createSessionTracker({ startPosition, now = Date.now, idleMs = DEFAULT_IDLE_MS, dwellMs = DEFAULT_DWELL_MS }: TrackerOptions): SessionTracker {
  const startedAt = now();
  const startPage = Math.max(0, Math.floor(startPosition));
  let activeMs = 0;
  let lastActivity: number | null = startedAt;
  let isHidden = false;
  let currentPage = startPage;
  let pageSince = startedAt;
  const dwelled = new Set<number>();

  const accrue = (at: number) => {
    if (lastActivity !== null && !isHidden) activeMs += Math.min(Math.max(0, at - lastActivity), idleMs);
    lastActivity = isHidden ? null : at;
  };

  const settlePage = (at: number) => {
    if (!isHidden && at - pageSince >= dwellMs) dwelled.add(currentPage);
  };

  return {
    activity() {
      accrue(now());
    },
    position(page) {
      const at = now();
      const next = Math.max(0, Math.floor(page));
      accrue(at);
      if (next === currentPage) return;
      settlePage(at);
      currentPage = next;
      pageSince = at;
    },
    hidden(value) {
      const at = now();
      if (value === isHidden) return;
      if (value) {
        accrue(at);
        settlePage(at);
        isHidden = true;
        lastActivity = null;
      } else {
        isHidden = false;
        lastActivity = at;
        pageSince = at;
      }
    },
    snapshot() {
      const at = now();
      const pages = new Set(dwelled);
      if (!isHidden && at - pageSince >= dwellMs) pages.add(currentPage);
      // A final stretch without interaction counts up to the idle limit.
      const tail = lastActivity !== null && !isHidden ? Math.min(Math.max(0, at - lastActivity), idleMs) : 0;
      pages.delete(startPage);
      return {
        startedAt,
        endedAt: at,
        startPage,
        endPage: currentPage,
        pages: pages.size,
        activeSeconds: Math.round((activeMs + tail) / 1000),
      };
    },
  };
}

/** Sessions worth keeping: at least one page or one minute of reading. */
export function isMeaningfulSession(snapshot: Pick<TrackerSnapshot, "pages" | "activeSeconds">) {
  return snapshot.pages >= 1 || snapshot.activeSeconds >= 60;
}

/** Characters of text per printed page, used for reflowable books. */
export const CHARS_PER_PAGE = 1800;
