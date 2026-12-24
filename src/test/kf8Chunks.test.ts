import { describe, expect, it } from "vitest";
import { splitKf8Chunks, splitTextRecordPayloads } from "../lib/lyceum/mobi/azw3Writer";

const encode = (text: string) => new TextEncoder().encode(text);
const pieces = (text: string) => splitKf8Chunks(encode(text)).map((piece) => new TextDecoder("utf-8", { fatal: true }).decode(piece));

describe("cutting a chapter for Kindle", () => {
  it("never cuts inside a tag", () => {
    const text = Array.from({ length: 3000 }, (_, i) => `<blockquote class="reto" aid="${i.toString(32)}">Coração ${"é".repeat(i % 37)}</blockquote>`).join("");
    const cut = pieces(text);
    expect(cut.length).toBeGreaterThan(10);
    expect(cut.join("")).toBe(text);
    for (const piece of cut) {
      expect(piece.startsWith("<")).toBe(true);
      expect(piece.endsWith(">") || piece.lastIndexOf(">") > piece.lastIndexOf("<")).toBe(true);
      expect(encode(piece).length).toBeLessThanOrEqual(8192);
    }
  });

  it("keeps whole a tag longer than a piece, and cuts long text between letters", () => {
    const long = `<p style="${"a".repeat(9000)}">${"ç".repeat(9000)}</p>`;
    const cut = pieces(long);
    expect(cut.join("")).toBe(long);
    expect(cut[0]!.endsWith('">')).toBe(true);
  });
});

describe("text records for Kindle", () => {
  it("are all 4096 bytes, with the rest of a cut character after them", () => {
    const text = encode(`a${"é".repeat(5000)}${"日".repeat(5000)}`);
    const records = splitTextRecordPayloads(text);
    expect(records.slice(0, -1).every((record) => record.raw.length === 4096)).toBe(true);
    expect(records[0]!.overlap.length).toBe(1);
    expect(Buffer.concat(records.map((record) => record.raw)).equals(Buffer.from(text))).toBe(true);
  });
});
