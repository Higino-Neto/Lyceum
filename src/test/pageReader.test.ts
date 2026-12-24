import { continuePassage, findPassage, pageLetters } from "../core/pdf-reader-core/text-anchor";
import { placeLeftByEpubReader } from "../../electron/services/epub-progress";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_PAGE_LOOK,
  MAX_FONT_SIZE,
  engineLook,
  hasSettablePages,
  normalizePageLook,
  normalizePlace,
  stepFontSize,
} from "../core/page-reader/look";
import { PageLines } from "../core/page-reader/lines";
import { isPdfSwapPages, scrollToKeepLine } from "../core/pdf-reader-core/contract";

describe("the look of the pages", () => {
  it("turns anything stored into a look the engine accepts", () => {
    expect(normalizePageLook(null)).toEqual(DEFAULT_PAGE_LOOK);
    expect(normalizePageLook({ fontSize: 900, font: "x", paper: "dark" })).toEqual({ ...DEFAULT_PAGE_LOOK, fontSize: MAX_FONT_SIZE, paper: "dark" });
    expect(normalizePageLook({ margin: "wide", spacing: "loose", paper: "#ABCDEF" })).toMatchObject({ margin: 76, lineHeight: 1.85, paper: "#abcdef" });
    expect(normalizePageLook({ margin: 9999, lineHeight: 0, paper: "red" })).toMatchObject({ margin: 110, lineHeight: 1.1, paper: "white" });
    expect(engineLook(DEFAULT_PAGE_LOOK)).toMatchObject({ lineHeight: null, justify: null, paper: "#ffffff" });
  });

  it("goes back through the same sizes it came by", () => {
    let size = 11;
    const up = [size];
    while (size < MAX_FONT_SIZE) up.push(size = stepFontSize(size, 1));
    const down = [size];
    while (size > 11) down.push(size = stepFontSize(size, -1));
    expect(down.reverse()).toEqual(up);
  });

  it("only takes places of the engine's own form", () => {
    expect(normalizePlace("3:1200")).toBe("3:1200");
    expect(normalizePlace("../x")).toBe("0:0");
  });

  it("leaves PDFs to their own pages", () => {
    expect(hasSettablePages("/a/Livro.AZW3")).toBe(true);
    expect(hasSettablePages("/a/livro.pdf")).toBe(false);
    expect(hasSettablePages(undefined)).toBe(false);
  });
});

/** chapter, letters, page, top, bottom */
function lineBytes(lines: number[][]): Uint8Array {
  const view = new DataView(new ArrayBuffer(lines.length * 20));
  lines.forEach((line, at) => line.forEach((value, field) => field < 3
    ? view.setUint32(at * 20 + field * 4, value, true)
    : view.setFloat32(at * 20 + field * 4, value, true)));
  return new Uint8Array(view.buffer);
}

describe("the lines of the pages", () => {
  const lines = new PageLines(lineBytes([
    [0, 0, 0, 0, 0], [1, 0, 1, 50, 62], [1, 40, 1, 64, 76], [1, 80, 2, 50, 62], [2, 0, 3, 50, 62],
  ]));

  it("goes from a height to the text and back", () => {
    expect(lines.place(1, 63)).toBe("1:40");
    expect(lines.place(1, 900)).toBe("1:40");
    expect(lines.place(0, 300)).toBe("0:0");
    expect(lines.place(99, 0)).toBe("2:0");
    expect(lines.find("1:79")).toEqual({ page: 1, top: 64, bottom: 76 });
    expect(lines.find("1:9999")).toEqual({ page: 2, top: 50, bottom: 62 });
    expect(new PageLines(new Uint8Array()).find("1:2")).toEqual({ page: 0, top: 0, bottom: 0 });
  });
});

describe("where the EPUB reader left a book", () => {
  const lines = new PageLines(lineBytes([
    [0, 0, 0, 0, 0], [1, 0, 1, 50, 62], [1, 100, 2, 50, 62], [2, 0, 3, 50, 62], [2, 100, 4, 50, 62],
  ]));

  it("goes to the same chapter, or as far into the book", () => {
    expect(lines.near({ section: 1, sections: 3, sectionProgress: 0 })).toMatch(/^1:/);
    expect(lines.near({ percentage: 1 })).toMatch(/^2:/);
    expect(lines.near({ percentage: 0 })).toMatch(/^0:/);
  });

  it("reads its annotations, and nothing else", () => {
    expect(placeLeftByEpubReader(JSON.stringify({ sectionIndex: 2, percentage: 0.4 }))).toMatchObject({ section: 2, percentage: 0.4 });
    expect(placeLeftByEpubReader("[]")).toBeNull();
    expect(placeLeftByEpubReader("not json")).toBeNull();
    expect(placeLeftByEpubReader(null)).toBeNull();
  });
});

describe("a passage in pages set again", () => {
  const letters = (text: string) => pageLetters(text).text;

  it("is found whatever the line breaks and quotation marks", () => {
    const page = pageLetters("Ele disse: “Não é possí-\nvel, disse ela.”");
    const [match] = findPassage(page.text, letters("não é possível"));
    expect(match).toBeDefined();
    expect(page.offsets[match!.start]).toBe(12);
  });

  it("goes on in the next page", () => {
    const passage = letters("uma frase que atravessa a página inteira");
    const [match] = findPassage(letters("começo. Uma frase que atra"), passage);
    expect(match).toBeDefined();
    expect(continuePassage(letters("vessa a página inteira. Fim"), passage, match!.until)).toMatchObject({ start: 0, until: passage.length });
    expect(findPassage(letters("outra coisa"), passage)).toEqual([]);
  });
});

describe("swapping pages in the viewer", () => {
  it("does not move the sheet while the line stays in sight", () => {
    expect(scrollToKeepLine({ top: 300, bottom: 320 }, 1000)).toBe(0);
    expect(scrollToKeepLine({ top: 900, bottom: 920 }, 1000)).toBe(420);
    expect(scrollToKeepLine({ top: -100, bottom: -80 }, 1000)).toBe(-200);
  });

  it("only loads pages of the engine", () => {
    const spot = { page: 1, top: 0, bottom: 0 };
    expect(isPdfSwapPages({ url: "lyceum-pdf://document/a1.pdf", spot, paper: "#fff" })).toBe(true);
    expect(isPdfSwapPages({ url: "https://example.com/a.pdf", spot, paper: "#fff" })).toBe(false);
  });
});

/** An engine that answers slowly, dies on a font size of 13 and writes the look down. */
const FAKE = `#!/usr/bin/env node
const fs = require("node:fs");
require("node:readline").createInterface({ input: process.stdin }).on("line", async (line) => {
  const request = JSON.parse(line);
  const answer = (value) => console.log(JSON.stringify({ id: request.id, ...value }));
  if (request.op === "open") return answer({ title: "t", warnings: [] });
  if (request.look.fontSize === 13) process.exit(3);
  await new Promise((done) => setTimeout(done, 60));
  const lines = Buffer.alloc(60);
  [0, 1, 2].forEach((page) => { lines.writeUInt32LE(1, page * 20); lines.writeUInt32LE(page, page * 20 + 4); lines.writeUInt32LE(page, page * 20 + 8); });
  fs.writeFileSync(request.lines, lines);
  fs.writeFileSync(request.out, String(request.look.fontSize));
  answer({ pages: 3, pictures: false, printed: [1, 2, 3], place: "1:5", spot: { page: 0, top: 1, bottom: 2 }, milliseconds: 60 });
});
process.stdin.on("end", () => process.exit(0));
`;

describe.skipIf(process.platform === "win32")("page sessions", () => {
  let folder: string;
  let service: typeof import("../../electron/services/page-reader");
  const look = (fontSize: number) => ({ ...DEFAULT_PAGE_LOOK, fontSize });

  beforeAll(async () => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "lyceum-pages-test-"));
    const engine = path.join(folder, "engine.cjs");
    fs.writeFileSync(engine, FAKE, { mode: 0o755 });
    vi.stubEnv("LYCEUM_PAGE_ENGINE", engine);
    service = await import("../../electron/services/page-reader");
  });
  afterAll(() => {
    service.closePageSessions();
    vi.unstubAllEnvs();
    fs.rmSync(folder, { recursive: true, force: true });
  });

  it("sets the last look asked for, skipping those in between", async () => {
    const session = service.openPageSession("1:a", "/book.epub");
    const results = await Promise.all([10, 11, 12].map((size) => session.set(look(size), "0:0")));
    expect(results.map(Boolean)).toEqual([true, false, true]);
    expect(fs.readFileSync(service.pageFileForUrl(results[2]!.url)!, "utf8")).toBe("12");
    session.forgetBefore(results[2]!.url);
    expect(service.pageFileForUrl(results[0]!.url)).toBeNull();
    expect(service.pageFileForUrl("lyceum-pdf://document/../../etc/passwd")).toBeNull();
    expect(service.pageFileForUrl("lyceum-pdf://document/abc.pdf")).toBeNull();
  });

  it("starts the engine again when it dies", async () => {
    const session = service.openPageSession("1:b", "/book.epub");
    const before = await session.set(look(11), "0:0");
    await expect(session.set(look(13), "0:0")).rejects.toThrow(/ended/);
    expect(fs.existsSync(service.pageFileForUrl(before!.url)!)).toBe(true);
    expect((await session.set(look(12), "0:0"))?.pages).toBe(3);
  });

  it("sets the pages again when their folder is gone", async () => {
    const session = service.openPageSession("1:g", "/book.epub");
    const first = await session.set(look(12), "0:0");
    fs.rmSync(service.outputFolder(), { recursive: true });
    const again = await session.set(look(12), "0:0");
    expect(again!.url).not.toBe(first!.url);
    expect(fs.existsSync(service.pageFileForUrl(again!.url)!)).toBe(true);
  });

  it("clears what a crash left, not the pages of an app still open", () => {
    const parent = path.join(folder, "parent");
    // process 1 is always there
    for (const name of ["pages-1-live", "pages-old", "pages-4194399-dead", "other"]) fs.mkdirSync(path.join(parent, name), { recursive: true });
    service.setPagesFolder(parent);
    expect(fs.readdirSync(parent).sort()).toEqual(["other", "pages-1-live"]);
  });

  it("ends the engine once the pages are set, and still answers", async () => {
    const session = service.openPageSession("1:c", "/book.epub");
    const child = () => (session as unknown as { child: unknown }).child;
    const first = await session.set(look(12), "0:0");
    await vi.waitFor(() => expect(child()).toBeNull(), { timeout: 5000 });
    expect(session.place(2, 0)).toBe("1:2");
    // A tab come back to: the same pages, without the engine.
    service.releasePageSession("1:c");
    const back = await service.openPageSession("1:c", "/book.epub").set(look(12), "1:2");
    expect(back).toMatchObject({ url: first!.url, spot: { page: 2 } });
    expect(child()).toBeNull();
    expect((await session.set(look(14), "1:2"))?.url).not.toBe(first!.url);
  });

  it("opens the books that are not PDFs, unless the EPUB reader is preferred", () => {
    expect(service.opensAsPages("/a.epub")).toBe(true);
    expect(service.opensAsPages("/a.kfx")).toBe(true);
    service.setPageReaderEnabled(false);
    expect(service.opensAsPages("/a.epub")).toBe(false);
    service.setPageReaderEnabled(true);
    expect(service.opensAsPages("/a.pdf")).toBe(false);
  });
});
