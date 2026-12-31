/** One file at a time: the queue behind scans, covers and page counts. */
import { emitLibraryChanged } from "./library-events";

interface LibraryJob {
  key: string;
  run: () => Promise<boolean | void>;
}

class LibraryJobQueue {
  private queue: LibraryJob[] = [];
  private queuedKeys = new Set<string>();
  private active = 0;
  private scheduled = false;
  private changedSinceEmit = 0;
  private emitTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly maxConcurrency = 1) {}

  enqueue(job: LibraryJob): boolean {
    if (this.queuedKeys.has(job.key)) return false;
    this.queuedKeys.add(job.key);
    this.queue.push(job);
    this.schedule();
    return true;
  }

  private schedule() {
    if (this.scheduled) return;
    this.scheduled = true;
    setImmediate(() => {
      this.scheduled = false;
      void this.processNext();
    });
  }

  private async processNext() {
    while (this.active < this.maxConcurrency && this.queue.length > 0) {
      const job = this.queue.shift();
      if (!job) return;

      this.active++;
      this.queuedKeys.delete(job.key);

      setImmediate(async () => {
        try {
          const changed = await job.run();
          if (changed !== false) {
            this.changedSinceEmit++;
            if (this.changedSinceEmit >= 6) {
              this.flushChanges();
            }
          }
        } catch (error) {
          console.error("[LibraryService] Background job error:", error);
        } finally {
          this.active--;
          if (this.queue.length > 0) {
            this.schedule();
          } else {
            this.flushChanges();
          }
        }
      });
    }
  }

  private flushChanges() {
    if (this.changedSinceEmit === 0) return;
    if (this.emitTimer) return;
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null;
      if (this.changedSinceEmit === 0) return;
      this.changedSinceEmit = 0;
      emitLibraryChanged?.();
    }, 500);
  }
}

export const libraryJobQueue = new LibraryJobQueue(1);
