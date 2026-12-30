import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { Worker } from "node:worker_threads";
import type { BookFileType, EpubMetadata, GenerateThumbnailOptions, PdfMetadata } from "../services/document-processing";
import { generateFileHashFromBuffer } from "../services/file-service";
import type {
  FileConversionWorkerResult,
  HashFileResult,
  InspectBookResult,
  MetadataMutationWorkerResult,
  WorkerRequest,
  WorkerResponse,
  WorkerTaskKind,
  WorkerTaskPayloads,
  WorkerTaskResults,
} from "./protocol";
import {
  getProcessingWorkerPathCandidates,
  resolveProcessingWorkerPath as resolveWorkerPath,
} from "./workerPath";

/** PDF, ZIP and image libraries, loaded here only when a worker could not do the job. */
const loadProcessing = () => import("../services/document-processing");

const STARTUP_TIMEOUT_MS = 5_000;
const HEALTH_CHECK_TIMEOUT_MS = 3_000;
const WORKER_RETRY_COOLDOWN_MS = 10_000;
const DEFAULT_TASK_TIMEOUT_MS = 2 * 60_000;
const CONVERSION_TIMEOUT_MS = 45 * 60_000;

export class WorkerTaskError extends Error {
  constructor(message: string, readonly taskKind: WorkerTaskKind, readonly workerStack?: string) {
    super(message);
    this.name = "WorkerTaskError";
  }
}

export function resolveProcessingWorkerPath(): string {
  return resolveWorkerPath({
    moduleUrl: import.meta.url,
    resourcesPath: (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath,
    appRoot: process.env.APP_ROOT,
  });
}

export function getProcessingWorkerDiagnostics() {
  const environment = {
    moduleUrl: import.meta.url,
    resourcesPath: (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath,
    appRoot: process.env.APP_ROOT,
  };
  const candidates = getProcessingWorkerPathCandidates(environment);
  const resolvedPath = resolveWorkerPath(environment);
  return {
    resolvedPath,
    exists: fs.existsSync(resolvedPath),
    insideAsar: resolvedPath.includes("app.asar"),
    candidates: candidates.map((candidate) => ({ path: candidate, exists: fs.existsSync(candidate) })),
  };
}

interface RunOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  onProgress?: (progress: number, message?: string) => void;
}

interface PendingTask<K extends WorkerTaskKind = WorkerTaskKind> {
  request: WorkerRequest<WorkerTaskPayloads[K]>;
  resolve: (value: WorkerTaskResults[K]) => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
  signal?: AbortSignal;
  abortListener?: () => void;
  onProgress?: RunOptions["onProgress"];
  slot?: WorkerSlot;
}

interface WorkerSlot {
  worker: Worker;
  ready: boolean;
  busy: boolean;
  startupTimeout: ReturnType<typeof setTimeout>;
  idleTimer?: ReturnType<typeof setTimeout>;
  current?: PendingTask;
}

/** Workers exit after this long without work; the next task starts a new one (~50 ms). */
const IDLE_WORKER_MS = 20_000;

class ProcessingWorkerPool {
  private slots = new Set<WorkerSlot>();
  private queue: PendingTask[] = [];
  private counter = 0;
  private disposed = false;
  private retryAfter = 0;
  private lastFailure: Error | null = null;

  constructor(private size: number, private readonly workerPath: string) {
    if (!fs.existsSync(workerPath)) throw new Error(`Processing worker bundle not found: ${workerPath}`);
    this.spawnWorker();
  }

  get available() {
    return !this.disposed;
  }

  /** Caps how many workers may run at once (economy mode lowers it). */
  setSize(size: number) {
    this.size = Math.max(1, size);
  }

  run<K extends WorkerTaskKind>(kind: K, payload: WorkerTaskPayloads[K], options: RunOptions = {}): Promise<WorkerTaskResults[K]> {
    if (this.disposed) return Promise.reject(new Error("Processing worker pool is disposed"));
    if (Date.now() < this.retryAfter) {
      return Promise.reject(new Error(
        `Processing worker is temporarily unavailable after startup failure: ${this.lastFailure?.message || "unknown error"}`,
      ));
    }
    const requestId = `worker-${process.pid}-${Date.now().toString(36)}-${++this.counter}`;
    return new Promise<WorkerTaskResults[K]>((resolve, reject) => {
      const timeoutMs = options.timeoutMs ?? (kind.startsWith("convert-") ? CONVERSION_TIMEOUT_MS : DEFAULT_TASK_TIMEOUT_MS);
      const task = {
        request: { requestId, kind, payload },
        resolve,
        reject,
        signal: options.signal,
        onProgress: options.onProgress,
        timeout: setTimeout(() => this.cancelTask(requestId, new Error(`Worker task timed out after ${timeoutMs} ms: ${kind}`)), timeoutMs),
      } as PendingTask<K>;
      if (options.signal?.aborted) {
        clearTimeout(task.timeout);
        reject(new DOMException("Worker task aborted", "AbortError"));
        return;
      }
      if (options.signal) {
        task.abortListener = () => this.cancelTask(requestId, new DOMException("Worker task aborted", "AbortError"));
        options.signal.addEventListener("abort", task.abortListener, { once: true });
      }
      this.queue.push(task as PendingTask);
      this.scaleToDemand();
      this.pump();
    });
  }

  dispose() {
    this.disposed = true;
    const error = new Error("Processing worker pool disposed");
    for (const task of this.queue) this.finishTask(task, error);
    this.queue = [];
    for (const slot of this.slots) {
      clearTimeout(slot.startupTimeout);
      if (slot.current) this.finishTask(slot.current, error);
      if (slot.idleTimer) clearTimeout(slot.idleTimer);
      void slot.worker.terminate();
    }
    this.slots.clear();
  }

  /**
   * Each worker holds its own copy of pdf.js, sharp and friends (tens of MB):
   * once a burst of work is over, let them all go.
   */
  private scheduleIdleExit(slot: WorkerSlot) {
    if (slot.idleTimer) clearTimeout(slot.idleTimer);
    slot.idleTimer = setTimeout(() => {
      slot.idleTimer = undefined;
      if (this.disposed || slot.busy || this.queue.length > 0) return;
      this.slots.delete(slot);
      clearTimeout(slot.startupTimeout);
      void slot.worker.terminate().catch(() => undefined);
    }, IDLE_WORKER_MS);
    slot.idleTimer.unref?.();
  }

  private spawnWorker() {
    if (this.disposed) return;
    const worker = new Worker(this.workerPath, { name: "lyceum-processing" });
    const slot: WorkerSlot = {
      worker,
      ready: false,
      busy: false,
      startupTimeout: setTimeout(() => this.handleWorkerFailure(slot, new Error("Processing worker startup timed out")), STARTUP_TIMEOUT_MS),
    };
    this.slots.add(slot);
    worker.on("message", (message: WorkerResponse) => this.handleMessage(slot, message));
    worker.on("error", (error) => this.handleWorkerFailure(slot, error));
    worker.on("exit", (code) => {
      if (!this.disposed && this.slots.has(slot)) this.handleWorkerFailure(slot, new Error(`Processing worker exited with code ${code}`));
    });
  }

  private handleMessage(slot: WorkerSlot, message: WorkerResponse) {
    if (message.type === "ready") {
      clearTimeout(slot.startupTimeout);
      slot.ready = true;
      this.retryAfter = 0;
      this.lastFailure = null;
      this.pump();
      return;
    }
    if (message.type === "progress") {
      slot.current?.onProgress?.(message.progress, message.message);
      return;
    }
    const task = slot.current;
    if (!task || task.request.requestId !== message.requestId) return;
    slot.current = undefined;
    slot.busy = false;
    if (message.success) this.finishTask(task, undefined, message.value);
    else if ("error" in message) this.finishTask(task, new WorkerTaskError(message.error, task.request.kind, message.stack));
    this.pump();
    if (!slot.busy) this.scheduleIdleExit(slot);
  }

  private handleWorkerFailure(slot: WorkerSlot, error: Error) {
    if (!this.slots.delete(slot)) return;
    clearTimeout(slot.startupTimeout);
    if (slot.idleTimer) clearTimeout(slot.idleTimer);
    if (slot.current) this.finishTask(slot.current, error);
    void slot.worker.terminate().catch(() => undefined);
    this.lastFailure = error;
    this.retryAfter = Date.now() + WORKER_RETRY_COOLDOWN_MS;
    for (const task of this.queue) {
      this.finishTask(task, new Error(`Processing worker failed before it could run ${task.request.kind}: ${error.message}`));
    }
    this.queue = [];
    console.error("[processingClient] Processing worker stopped; retries are temporarily paused:", error);
  }

  private cancelTask(requestId: string, error: Error) {
    const queuedIndex = this.queue.findIndex((task) => task.request.requestId === requestId);
    if (queuedIndex >= 0) {
      const [task] = this.queue.splice(queuedIndex, 1);
      this.finishTask(task, error);
      return;
    }
    const slot = Array.from(this.slots).find((candidate) => candidate.current?.request.requestId === requestId);
    if (slot?.current) {
      this.finishTask(slot.current, error);
      slot.current = undefined;
      this.handleWorkerFailure(slot, error);
    }
  }

  private finishTask(task: PendingTask, error?: Error, value?: unknown) {
    clearTimeout(task.timeout);
    if (task.signal && task.abortListener) task.signal.removeEventListener("abort", task.abortListener);
    if (error) task.reject(error);
    else task.resolve(value as never);
  }

  private pump() {
    if (this.disposed) return;
    for (const slot of this.slots) {
      if (!slot.ready || slot.busy || this.queue.length === 0) continue;
      const task = this.queue.shift()!;
      if (slot.idleTimer) {
        clearTimeout(slot.idleTimer);
        slot.idleTimer = undefined;
      }
      slot.busy = true;
      slot.current = task;
      task.slot = slot;
      slot.worker.postMessage(task.request);
    }
  }

  private scaleToDemand() {
    const busyCount = Array.from(this.slots).filter((slot) => slot.busy).length;
    const demand = busyCount + this.queue.length;
    while (!this.disposed && this.slots.size < this.size && this.slots.size < demand) this.spawnWorker();
  }
}

let pool: ProcessingWorkerPool | null = null;
let economyMode = false;

/**
 * Workers to run at most: one per spare core (up to 4), at most 2 on
 * machines with 8 GB of RAM or less, and a single one in economy mode.
 */
function workerPoolSize() {
  if (economyMode) return 1;
  const cpuCount = os.availableParallelism?.() || os.cpus().length || 2;
  const byCpu = Math.max(1, Math.min(4, cpuCount - 1));
  const totalGb = os.totalmem() / 1024 ** 3;
  return totalGb <= 8 ? Math.min(2, byCpu) : byCpu;
}

/** Economy mode (performance setting): background processing uses one worker. */
export function setProcessingEconomyMode(enabled: boolean) {
  economyMode = enabled;
  pool?.setSize(workerPoolSize());
}

function getPool() {
  if (pool?.available) return pool;
  const workerPath = resolveProcessingWorkerPath();
  if (!fs.existsSync(workerPath)) return null;
  try {
    pool = new ProcessingWorkerPool(workerPoolSize(), workerPath);
    return pool;
  } catch (error) {
    console.error("[processingClient] Could not start processing workers:", error);
    return null;
  }
}

export function runProcessingTask<K extends WorkerTaskKind>(kind: K, payload: WorkerTaskPayloads[K], options?: RunOptions) {
  const activePool = getPool();
  if (!activePool) return Promise.reject(new Error(`Processing worker is unavailable at ${resolveProcessingWorkerPath()}`));
  return activePool.run(kind, payload, options);
}

export async function checkProcessingWorkers() {
  const result = await runProcessingTask("ping", {}, { timeoutMs: HEALTH_CHECK_TIMEOUT_MS });
  return result.pong;
}

export function disposeProcessingWorkers() {
  pool?.dispose();
  pool = null;
}

function inferFileType(filePath: string): BookFileType {
  if (/\.fb2\.zip$/i.test(filePath)) return "fb2";
  return (path.extname(filePath).slice(1).toLowerCase() || "pdf") as BookFileType;
}

export async function hashFile(filePath: string): Promise<HashFileResult> {
  try {
    return await runProcessingTask("hash-file", { filePath });
  } catch (error) {
    console.warn("[processingClient] hash worker failed; using main-thread fallback:", error);
    const hash = crypto.createHash("sha256");
    let fileSize = 0;
    for await (const chunk of fs.createReadStream(filePath)) {
      hash.update(chunk);
      fileSize += chunk.byteLength;
    }
    return { fileHash: hash.digest("hex"), fileSize };
  }
}

export async function findFileByHashInWorker(fileHash: string, searchPaths: string[], fileSize?: number) {
  return (await runProcessingTask("find-file-by-hash", { fileHash, searchPaths, fileSize })).filePath || null;
}

export async function readAndHash(filePath: string): Promise<HashFileResult & { buffer: ArrayBuffer }> {
  try {
    return await runProcessingTask("hash-file", { filePath, includeBuffer: true }) as HashFileResult & { buffer: ArrayBuffer };
  } catch (error) {
    console.warn("[processingClient] read/hash worker failed; using main-thread fallback:", error);
    const nodeBuffer = await fs.promises.readFile(filePath);
    const bytes = Uint8Array.from(nodeBuffer);
    return { buffer: bytes.buffer.slice(0), fileHash: generateFileHashFromBuffer(bytes), fileSize: nodeBuffer.length };
  }
}

export interface OpenFileInput {
  filePath: string;
  thumbnailsDir: string;
  fileType: BookFileType;
  force?: boolean;
  /** Also return the file's bytes (default true). */
  includeBuffer?: boolean;
}

export async function openAndProcess(input: OpenFileInput): Promise<InspectBookResult & { buffer?: ArrayBuffer }> {
  const { includeBuffer = true, ...task } = input;
  try {
    return await runProcessingTask("inspect-book", {
      ...task,
      includeBuffer,
      includeMetadata: true,
      includeThumbnail: true,
    }) as InspectBookResult & { buffer?: ArrayBuffer };
  } catch (error) {
    console.warn("[processingClient] inspection worker failed; using main-thread fallback:", error);
    const { extractBookMetadata, generateThumbnail, getBookPageCount } = await loadProcessing();
    const base = includeBuffer ? await readAndHash(input.filePath) : await hashFile(input.filePath);
    const [metadata, numPages, thumbnailPath] = await Promise.all([
      extractBookMetadata(input.filePath, input.fileType),
      getBookPageCount(input.filePath, input.fileType),
      generateThumbnail(input.filePath, base.fileHash, { thumbnailsDir: input.thumbnailsDir, force: input.force, fileType: input.fileType }),
    ]);
    return { ...base, metadata: metadata || undefined, numPages, thumbnailPath: thumbnailPath || undefined };
  }
}

export async function inspectBookFile(input: WorkerTaskPayloads["inspect-book"]): Promise<InspectBookResult> {
  return runProcessingTask("inspect-book", input);
}

/** Pages of the printed book, for one the page engine sets; null when it cannot. */
export async function countPrintedPagesInWorker(filePath: string): Promise<number | null> {
  try {
    return (await runProcessingTask("count-pages", { filePath })).pages;
  } catch {
    return null;
  }
}

export async function generateThumbnailInWorker(filePath: string, fileHash: string, options: GenerateThumbnailOptions) {
  const fileType = options.fileType || inferFileType(filePath);
  try {
    return (await runProcessingTask("generate-thumbnail", {
      filePath,
      fileHash,
      thumbnailsDir: options.thumbnailsDir,
      fileType,
      force: options.force,
      firstPage: options.firstPage,
    })).thumbnailPath || null;
  } catch (error) {
    console.warn("[processingClient] thumbnail worker failed; using main-thread fallback:", error);
    return (await loadProcessing()).generateThumbnail(filePath, fileHash, options);
  }
}

export async function convertViaLyceumInWorker(payload: WorkerTaskPayloads["convert-via-lyceum"], options?: RunOptions) {
  return runProcessingTask("convert-via-lyceum", payload, { timeoutMs: CONVERSION_TIMEOUT_MS, ...options });
}

export async function convertPdfToEpubInWorker(payload: WorkerTaskPayloads["convert-pdf-to-epub"], options?: RunOptions) {
  return runProcessingTask("convert-pdf-to-epub", payload, { timeoutMs: CONVERSION_TIMEOUT_MS, ...options });
}

export async function convertEpubToPdfInWorker(payload: WorkerTaskPayloads["convert-epub-to-pdf"], options?: RunOptions) {
  return runProcessingTask("convert-epub-to-pdf", payload, { timeoutMs: CONVERSION_TIMEOUT_MS, ...options });
}

export async function extractVocabularyInWorker(filePath: string) {
  return (await runProcessingTask("extract-vocabulary", { filePath })).words;
}

export async function findIsbnInWorker(filePath: string, fileType: string | null) {
  return runProcessingTask("find-isbn", { filePath, fileType });
}

export async function writeBookMetadataInWorker(input: WorkerTaskPayloads["write-book-metadata"]) {
  return runProcessingTask("write-book-metadata", input, { timeoutMs: CONVERSION_TIMEOUT_MS });
}

export async function applyBookCoverInWorker(payload: WorkerTaskPayloads["apply-book-cover"]): Promise<MetadataMutationWorkerResult> {
  return runProcessingTask("apply-book-cover", payload, { timeoutMs: CONVERSION_TIMEOUT_MS });
}

export async function writeOwnCoverInWorker(filePath: string, fileType: string, outputPath: string) {
  return (await runProcessingTask("own-cover", { filePath, fileType, outputPath })).written;
}

export async function prepareCoverImageInWorker(sourcePath: string, outputPath: string) {
  return (await runProcessingTask("prepare-cover-image", { sourcePath, outputPath })).outputPath;
}

export async function exportOutputPreviewInWorker(payload: WorkerTaskPayloads["output-preview-export"], options?: RunOptions) {
  return runProcessingTask("output-preview-export", payload, { timeoutMs: CONVERSION_TIMEOUT_MS, ...options });
}

export async function runPdfToolInWorker(request: WorkerTaskPayloads["pdf-tool"], options?: RunOptions) {
  return runProcessingTask("pdf-tool", request, { timeoutMs: CONVERSION_TIMEOUT_MS, ...options });
}

export async function validateAzw3InWorker(filePath: string) {
  return runProcessingTask("validate-azw3", { filePath });
}

export async function inspectKindleBookInWorker(payload: WorkerTaskPayloads["inspect-kindle-book"]) {
  return runProcessingTask("inspect-kindle-book", payload);
}

export async function buildApnxInWorker(payload: WorkerTaskPayloads["build-apnx"]) {
  return runProcessingTask("build-apnx", payload);
}

export async function estimateConvertedSizeInWorker(payload: WorkerTaskPayloads["estimate-converted-size"]) {
  return (await runProcessingTask("estimate-converted-size", payload)).bytes;
}

export type { BookFileType, PdfMetadata, EpubMetadata, FileConversionWorkerResult };

export async function prepareLearningDocumentInWorker(
  payload: WorkerTaskPayloads["prepare-learning-document"],
  options?: RunOptions,
) {
  return runProcessingTask("prepare-learning-document", payload, { timeoutMs: 10 * 60 * 1000, ...options });
}

export async function prepareDocxPrintInWorker(
  payload: WorkerTaskPayloads["prepare-docx-print"],
  options?: RunOptions,
) {
  return runProcessingTask("prepare-docx-print", payload, { timeoutMs: CONVERSION_TIMEOUT_MS, ...options });
}
