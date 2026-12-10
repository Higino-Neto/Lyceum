import type { MobileLibraryState } from "../types";

/**
 * Debounced library writer. Callers hand it every new state; it writes at
 * most once per `delayMs` (and immediately on flush), so a burst of page
 * turns becomes a single small transaction. A failed write keeps the last
 * persisted snapshot, so the next attempt rewrites everything that changed.
 */
export interface LibraryPersister {
  schedule(state: MobileLibraryState): void;
  flush(): Promise<void>;
  dispose(): void;
}

export function createLibraryPersister({
  initial,
  write,
  delayMs = 900,
  onError,
  timers = { set: (fn: () => void, ms: number) => setTimeout(fn, ms) as unknown as number, clear: (id: number) => clearTimeout(id) },
}: {
  initial: MobileLibraryState;
  write: (previous: MobileLibraryState, next: MobileLibraryState) => Promise<void>;
  delayMs?: number;
  onError?: (error: unknown) => void;
  timers?: { set: (fn: () => void, ms: number) => number; clear: (id: number) => void };
}): LibraryPersister {
  let persisted = initial;
  let pending: MobileLibraryState | null = null;
  let timer: number | null = null;
  let running: Promise<void> = Promise.resolve();

  const run = () => {
    timer = null;
    running = running.then(async () => {
      const next = pending;
      if (!next || next === persisted) return;
      pending = null;
      try {
        await write(persisted, next);
        persisted = next;
      } catch (error) {
        if (!pending) pending = next;
        onError?.(error);
      }
    });
    return running;
  };

  return {
    schedule(state) {
      if (state === persisted && !pending) return;
      pending = state;
      if (timer === null) timer = timers.set(() => { void run(); }, delayMs);
    },
    flush() {
      if (timer !== null) {
        timers.clear(timer);
        timer = null;
      }
      return run();
    },
    dispose() {
      if (timer !== null) timers.clear(timer);
      timer = null;
    },
  };
}
