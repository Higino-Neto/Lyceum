// @vitest-environment node
/**
 * Performance regressions: inputs scaled so the old quadratic code paths
 * took tens of seconds while the current ones take about a second. The
 * budgets are loose on purpose (shared CI machines); they catch a return to
 * quadratic behaviour, not small slowdowns. Budgets are in CPU time of this
 * process, not wall time: the full suite runs many files in parallel, and
 * waiting for a core must not count as a slow conversion.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { convertViaLyceum } from "../lib/lyceum";
import { insertAnchors } from "../lib/lyceum/mobi/mobiReader";
import { paginateTextual } from "../lib/lyceum/pagination/paginate";
import type { LyceumTextualContent } from "../lib/lyceum/schema/types";

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

const paragraph = "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.";

/** CPU milliseconds (user + system) this process spent since `start`. */
function cpuMs(start: NodeJS.CpuUsage) {
  const used = process.cpuUsage(start);
  return (used.user + used.system) / 1000;
}

function timed<T>(run: () => T): { value: T; ms: number } {
  const start = process.cpuUsage();
  const value = run();
  return { value, ms: cpuMs(start) };
}

describe("conversion performance", () => {
  it("places 40,000 MOBI filepos anchors in linear time", () => {
    const text = Array.from({ length: 40_000 }, (_, index) => `<p>Entry ${index} <b>word</b></p>`).join("");
    const positions = new Set(Array.from({ length: 40_000 }, (_, index) => Math.floor((index * text.length) / 40_000)));
    const { value, ms } = timed(() => insertAnchors(text, positions));
    expect(value.match(/<a id="filepos/g)).toHaveLength(positions.size);
    expect(value.replace(/<a id="filepos\d+"><\/a>/g, "")).toBe(text);
    expect(ms).toBeLessThan(3_000);
  });

  it("paginates a 300-chapter book holding one chapter DOM at a time", () => {
    const chapters = Array.from({ length: 300 }, (_, index) => ({
      id: `c${index}`,
      href: `text/c${index}.xhtml`,
      title: `Chapter ${index}`,
      mediaType: "application/xhtml+xml",
      xhtml: `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>C</title></head><body>${`<p>${paragraph}</p>`.repeat(60)}</body></html>`,
    }));
    const textual = { chapters, toc: [], resources: [], fulltext: "" } as unknown as LyceumTextualContent;
    const { value, ms } = timed(() => paginateTextual(textual, { mode: "estimate", charsPerPage: 1500 }));
    expect(value.pageMap?.pages.length).toBeGreaterThan(1000);
    expect(ms).toBeLessThan(20_000);
  }, 60_000);

  it("resolves thousands of internal links when building AZW3", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lyceum-perf-"));
    roots.push(root);
    const notes = 4_000;
    const body = [
      ...Array.from({ length: notes }, (_, index) => `<p>${paragraph} <a href="#note-${index}">${index}</a></p>`),
      "<h2>Notes</h2>",
      ...Array.from({ length: notes }, (_, index) => `<p id="note-${index}">Note ${index}.</p>`),
    ].join("\n");
    const source = path.join(root, "notes.html");
    fs.writeFileSync(source, `<!DOCTYPE html><html><head><title>Notes</title></head><body><h1>Notes</h1>${body}</body></html>`);
    const start = process.cpuUsage();
    const result = await convertViaLyceum({ sourcePath: source, sourceFormat: "html", targetFormat: "azw3", outputPath: path.join(root, "notes.azw3"), packageRoot: path.join(root, "pkg") });
    expect(result.outputPath).toBeTruthy();
    expect(cpuMs(start)).toBeLessThan(45_000);
  }, 180_000);
});
