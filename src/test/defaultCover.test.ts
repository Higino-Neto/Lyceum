// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import AdmZip from "adm-zip";
import { afterEach, describe, expect, it } from "vitest";
import { convertViaLyceum } from "../lib/lyceum";
import { renderCoverSvg } from "../lib/lyceum/images/defaultCover";

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("default cover", () => {
  it("is deterministic and escapes the text", () => {
    const svg = renderCoverSvg("War & Peace: A Very Long Title That Has To Wrap Over Several Lines", "Leo Tolstoy");
    expect(svg).toBe(renderCoverSvg("War & Peace: A Very Long Title That Has To Wrap Over Several Lines", "Leo Tolstoy"));
    expect(svg).toContain("War &amp; Peace");
    expect(svg).toContain("LEO TOLSTOY");
    expect((svg.match(/<text /g) ?? []).length).toBeGreaterThan(2);
  });

  it("is added to EPUB output of a coverless TXT, and can be turned off", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lyceum-cover-"));
    roots.push(root);
    const source = path.join(root, "book.txt");
    fs.writeFileSync(source, "Chapter 1\n\nSome text for the book.\n");
    const withCover = path.join(root, "with.epub");
    const result = await convertViaLyceum({ sourcePath: source, sourceFormat: "txt", targetFormat: "epub", outputPath: withCover, packageRoot: path.join(root, "a") });
    expect(result.importReport.stats.generatedCover).toBe(true);
    const opf = new AdmZip(withCover).getEntries().find((entry) => entry.entryName.endsWith(".opf"))!.getData().toString("utf8");
    expect(opf).toMatch(/properties="cover-image"/);
    const image = new AdmZip(withCover).getEntries().find((entry) => entry.entryName.endsWith("lyceum-cover.jpg"))!.getData();
    expect(image.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))).toBe(true);

    const without = path.join(root, "without.epub");
    await convertViaLyceum({ sourcePath: source, sourceFormat: "txt", targetFormat: "epub", outputPath: without, packageRoot: path.join(root, "b"), conversionOptions: { generateCover: false } });
    expect(new AdmZip(without).getEntries().some((entry) => entry.entryName.endsWith("lyceum-cover.jpg"))).toBe(false);
  }, 30_000);
});
