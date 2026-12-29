// @vitest-environment node
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { downloadInParts } from "./parallel-download";

const content = crypto.randomBytes(9 * 1024 * 1024 + 17);
const sha512 = crypto.createHash("sha512").update(content).digest("base64");
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "lyceum-parts-"));
const file = path.join(folder, "update.bin");
let base = "";
let broken = 0;

const server = http.createServer((request, response) => {
  if (request.url === "/release") {
    response.writeHead(302, { Location: "/asset" }).end();
    return;
  }
  const range = /bytes=(\d+)-(\d+)/.exec(request.headers.range ?? "");
  if (request.url === "/whole" || !range) {
    response.writeHead(200).end(content);
    return;
  }
  const [from, to] = [Number(range[1]), Number(range[2])];
  response.writeHead(206, { "Content-Range": `bytes ${from}-${to}/${content.length}`, "Content-Length": to - from + 1 });
  // The first connection to a part falls in the middle of it.
  if (from > 0 && broken === 0) {
    broken += 1;
    response.write(content.subarray(from, from + 1000), () => response.destroy());
    return;
  }
  response.end(content.subarray(from, to + 1));
});

beforeAll(async () => {
  await new Promise<void>((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.close();
  fs.rmSync(folder, { recursive: true, force: true });
});

describe("download in parts", () => {
  it("joins the parts, goes on after a connection falls, and says how far it is", async () => {
    let last = { percent: 0, transferred: 0 };
    await downloadInParts(`${base}/release`, file, { sha512, onProgress: (progress) => { last = progress; } });
    expect(fs.readFileSync(file).equals(content)).toBe(true);
    expect(broken).toBe(1);
    expect(last).toMatchObject({ percent: 100, transferred: content.length });
  });

  it("keeps nothing that is wrong, canceled, or not sent in parts", async () => {
    await expect(downloadInParts(`${base}/asset`, file, { sha512: "other" })).rejects.toThrow("sha512");
    expect(fs.existsSync(file)).toBe(false);
    await expect(downloadInParts(`${base}/whole`, file)).rejects.toThrow("No parts");
    await expect(downloadInParts(`${base}/asset`, file, { signal: AbortSignal.abort() })).rejects.toThrow();
    expect(fs.existsSync(file)).toBe(false);
  });
});
