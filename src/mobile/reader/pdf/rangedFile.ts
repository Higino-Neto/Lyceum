/**
 * Byte-range reads from the app's local file server.
 *
 * The Capacitor file server answers `Range: bytes=a-b` with a 206 that starts
 * at `a` but then streams the rest of the file. pdf.js reads every range
 * response to the end, so each small request on a large PDF moved tens of
 * megabytes. These helpers stop reading as soon as the requested bytes are in.
 */
type FetchLike = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<Response>;

/** Reads exactly `end - begin` bytes (or fewer at the end of the file) starting at `begin`. */
export async function readRange(url: string, begin: number, end: number, fetchImpl: FetchLike = fetch): Promise<Uint8Array> {
  const wanted = Math.max(0, end - begin);
  const controller = new AbortController();
  const response = await fetchImpl(url, { headers: { Range: `bytes=${begin}-${end - 1}` }, signal: controller.signal });
  if (!response.ok) throw new Error(`Range request failed: ${response.status}`);
  // A server that ignores Range sends the file from byte 0.
  const skip = response.status === 206 ? 0 : begin;
  const out = new Uint8Array(wanted);
  let filled = 0;
  let skipped = 0;
  const reader = response.body?.getReader();
  if (!reader) {
    const all = new Uint8Array(await response.arrayBuffer());
    return all.slice(skip, skip + wanted);
  }
  try {
    while (filled < wanted) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      let chunk = value;
      if (skipped < skip) {
        const drop = Math.min(skip - skipped, chunk.byteLength);
        skipped += drop;
        chunk = chunk.subarray(drop);
      }
      const take = Math.min(chunk.byteLength, wanted - filled);
      out.set(chunk.subarray(0, take), filled);
      filled += take;
    }
  } finally {
    void reader.cancel().catch(() => undefined);
    controller.abort();
  }
  return filled === wanted ? out : out.slice(0, filled);
}

/** The file size, from the `Content-Range` total of a one-byte request. */
export async function remoteFileLength(url: string, fetchImpl: FetchLike = fetch): Promise<number | null> {
  const controller = new AbortController();
  const response = await fetchImpl(url, { headers: { Range: "bytes=0-0" }, signal: controller.signal });
  const total = Number(response.headers.get("content-range")?.split("/")[1]);
  void response.body?.cancel().catch(() => undefined);
  controller.abort();
  if (Number.isFinite(total) && total > 0) return total;
  const length = Number(response.headers.get("content-length"));
  return response.status === 200 && Number.isFinite(length) && length > 0 ? length : null;
}
