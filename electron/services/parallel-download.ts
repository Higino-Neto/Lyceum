/**
 * GitHub sends a release file at a few hundred KB/s over each connection, however
 * fast the line is. Asking for several parts of it at once multiplies that.
 */
import crypto from "node:crypto";
import fs from "node:fs";

const CONNECTIONS = 8;
const PART_BYTES = 4 * 1024 * 1024;
const ATTEMPTS = 4;
const STALLED_MS = 30_000;
const TELL_EVERY_MS = 500;

export interface DownloadProgress { total: number; delta: number; transferred: number; percent: number; bytesPerSecond: number }
export interface ParallelDownloadOptions {
  headers?: Record<string, string>;
  /** In base64, as in the update feed. */
  sha512?: string;
  signal?: AbortSignal;
  onProgress?: (progress: DownloadProgress) => void;
}

const wait = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

/** Throws when the server does not send parts, and leaves nothing behind. */
export async function downloadInParts(address: string, destination: string, options: ParallelDownloadOptions = {}): Promise<void> {
  const { signal } = options;
  // Node opens one connection for each request; Chromium would put them all in the same one.
  const ask = (url: string, from: number, to: number, stop: AbortSignal) => fetch(url, {
    headers: { ...options.headers, Range: `bytes=${from}-${to}`, "Accept-Encoding": "identity" }, signal: stop, redirect: "follow",
  });
  const first = await ask(address, 0, 0, AbortSignal.any([AbortSignal.timeout(STALLED_MS), ...(signal ? [signal] : [])]));
  await first.arrayBuffer();
  const total = Number(/^bytes 0-0\/(\d+)$/.exec(first.headers.get("content-range") ?? "")?.[1]);
  if (first.status !== 206 || !(total > 0)) throw new Error(`No parts from the server (${first.status})`);
  /** Past the redirects, whose address stops working after a while. */
  let source = first.url || address;

  const failed = new AbortController();
  const everyone = AbortSignal.any([failed.signal, ...(signal ? [signal] : [])]);
  const file = await fs.promises.open(destination, "w");
  const started = Date.now();
  let transferred = 0;
  let told = 0;
  let toldAt = started;
  const tell = (last = false) => {
    const now = Date.now();
    if (!last && now - toldAt < TELL_EVERY_MS) return;
    options.onProgress?.({
      total, transferred, delta: transferred - told, percent: (transferred / total) * 100,
      bytesPerSecond: Math.round(transferred / Math.max(0.001, (now - started) / 1000)),
    });
    told = transferred;
    toldAt = now;
  };

  const part = async (from: number, to: number) => {
    let done = from;
    for (let attempt = 1; ; attempt += 1) {
      const stalled = new AbortController();
      let timer = setTimeout(() => stalled.abort(), STALLED_MS);
      try {
        const answer = await ask(source, done, to, AbortSignal.any([stalled.signal, everyone]));
        if (answer.status !== 206 || !answer.body || !answer.headers.get("content-range")?.startsWith(`bytes ${done}-`)) {
          await answer.body?.cancel();
          source = address;
          throw new Error(`Part refused (${answer.status})`);
        }
        for await (const bytes of answer.body as unknown as AsyncIterable<Uint8Array>) {
          clearTimeout(timer);
          timer = setTimeout(() => stalled.abort(), STALLED_MS);
          if (done + bytes.length > to + 1) throw new Error("Part too long");
          await file.write(bytes, 0, bytes.length, done);
          done += bytes.length;
          transferred += bytes.length;
          tell();
        }
        if (done === to + 1) return;
        throw new Error("Part cut short");
      } catch (error) {
        if (everyone.aborted || attempt >= ATTEMPTS) throw error;
        await wait(500 * attempt);
      } finally {
        clearTimeout(timer);
      }
    }
  };

  try {
    const parts = Array.from({ length: Math.ceil(total / PART_BYTES) }, (_, index) => index * PART_BYTES);
    const worker = async () => {
      for (let from = parts.shift(); from !== undefined; from = parts.shift()) await part(from, Math.min(total, from + PART_BYTES) - 1);
    };
    const workers = await Promise.allSettled(Array.from({ length: CONNECTIONS }, () => worker().catch((error: unknown) => { failed.abort(); throw error; })));
    signal?.throwIfAborted();
    const problem = workers.find((result): result is PromiseRejectedResult => result.status === "rejected");
    if (problem) throw problem.reason;
    await file.close();
    if (options.sha512 && await sha512Of(destination) !== options.sha512) throw new Error("sha512 mismatch");
    tell(true);
  } catch (error) {
    await file.close().catch(() => undefined);
    await fs.promises.rm(destination, { force: true });
    throw error;
  }
}

async function sha512Of(filePath: string): Promise<string> {
  const hash = crypto.createHash("sha512");
  for await (const bytes of fs.createReadStream(filePath, { highWaterMark: 1024 * 1024 })) hash.update(bytes as Buffer);
  return hash.digest("base64");
}
