import { describe, expect, it } from "vitest";
import { readRange, remoteFileLength } from "../../mobile/reader/pdf/rangedFile";

const FILE = Uint8Array.from({ length: 1000 }, (_, index) => index % 251);

/** Like the app's file server: honours the range start, then streams to the end of the file in 64-byte chunks. */
function sloppyServer(ignoreRange = false) {
  const stats = { pulled: 0 };
  const fetchImpl = async (_url: string, init?: { headers?: Record<string, string> }) => {
    const match = /bytes=(\d+)-(\d+)/.exec(init?.headers?.Range ?? "");
    const start = match && !ignoreRange ? Number(match[1]) : 0;
    let offset = start;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (offset >= FILE.length) { controller.close(); return; }
        stats.pulled += 1;
        controller.enqueue(FILE.slice(offset, offset + 64));
        offset += 64;
      },
    }, { highWaterMark: 0 });
    return new Response(body, {
      status: match && !ignoreRange ? 206 : 200,
      headers: match && !ignoreRange ? { "content-range": `bytes ${start}-${match[2]}/${FILE.length}` } : { "content-length": String(FILE.length) },
    });
  };
  return { fetchImpl, stats };
}

describe("ranged reads from the local file server", () => {
  it("returns exactly the requested bytes and stops reading early", async () => {
    const { fetchImpl, stats } = sloppyServer();
    const chunk = await readRange("file", 100, 230, fetchImpl);
    expect([...chunk]).toEqual([...FILE.slice(100, 230)]);
    expect(stats.pulled).toBeLessThanOrEqual(3);
  });

  it("copes with a server that ignores Range", async () => {
    const { fetchImpl } = sloppyServer(true);
    expect([...await readRange("file", 500, 520, fetchImpl)]).toEqual([...FILE.slice(500, 520)]);
  });

  it("returns what exists at the end of the file", async () => {
    const { fetchImpl } = sloppyServer();
    expect((await readRange("file", 990, 1200, fetchImpl)).byteLength).toBe(10);
  });

  it("learns the file length from Content-Range", async () => {
    expect(await remoteFileLength("file", sloppyServer().fetchImpl)).toBe(1000);
    expect(await remoteFileLength("file", sloppyServer(true).fetchImpl)).toBe(1000);
  });
});
