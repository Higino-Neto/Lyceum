import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/** Counts the worker threads the pool starts and lets the test drive its timers. */
const state = vi.hoisted(() => ({ started: 0, terminated: 0, workerPath: "" }));

vi.mock("node:worker_threads", async () => {
  const { EventEmitter } = await import("node:events");
  class Worker extends EventEmitter {
    constructor() {
      super();
      state.started += 1;
      queueMicrotask(() => this.emit("message", { type: "ready", workerId: 1 }));
    }
    postMessage(request: { requestId: string }) {
      queueMicrotask(() => this.emit("message", { requestId: request.requestId, success: true, value: { pong: true } }));
    }
    async terminate() {
      state.terminated += 1;
      this.emit("exit", 1);
      return 1;
    }
  }
  return { Worker, default: { Worker } };
});
vi.mock("../../electron/workers/workerPath", () => ({
  getProcessingWorkerPathCandidates: () => [state.workerPath],
  resolveProcessingWorkerPath: () => state.workerPath,
}));

describe("processing workers", () => {
  let folder = "";
  beforeAll(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "lyceum-pool-"));
    state.workerPath = path.join(folder, "worker.js");
    fs.writeFileSync(state.workerPath, "");
    vi.useFakeTimers();
  });
  afterAll(() => {
    vi.useRealTimers();
    fs.rmSync(folder, { recursive: true, force: true });
  });

  it("all exit when idle and come back for the next task", async () => {
    const { checkProcessingWorkers, disposeProcessingWorkers } = await import("../../electron/workers/processingClient");
    await expect(checkProcessingWorkers()).resolves.toBe(true);
    expect(state).toMatchObject({ started: 1, terminated: 0 });

    await vi.advanceTimersByTimeAsync(60_000);
    expect(state.terminated).toBe(1);

    await expect(checkProcessingWorkers()).resolves.toBe(true);
    expect(state.started).toBe(2);
    disposeProcessingWorkers();
  }, 20_000); // starts real worker processes
});
