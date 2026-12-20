import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { openZip, writeZip } from "../lib/lyceum/package/zipArchive";

const text = (data: Uint8Array | null) => (data ? new TextDecoder().decode(data) : null);

describe("zipArchive", () => {
  it("writes archives other tools read, with the stored mimetype first", async () => {
    const archive = await writeZip([
      { name: "mimetype", data: "application/epub+zip", store: true },
      { name: "OEBPS/capítulo.xhtml", data: "olá ".repeat(500) },
      { name: "empty", data: "" },
    ]);
    expect(archive.subarray(30, 58).toString()).toBe("mimetypeapplication/epub+zip");
    const zip = await JSZip.loadAsync(archive, { checkCRC32: true });
    expect(await zip.file("OEBPS/capítulo.xhtml")!.async("text")).toBe("olá ".repeat(500));
    expect(await zip.file("empty")!.async("text")).toBe("");
    expect(archive.length).toBeLessThan(1000);
  });

  it("reads archives written by other tools", async () => {
    const zip = new JSZip();
    zip.file("a/b.txt", "hello ".repeat(100));
    zip.file("stored", "raw", { compression: "STORE" });
    const reader = await openZip(await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" }));
    expect(reader.names).toEqual(["a/b.txt", "stored"]);
    expect(text(await reader.read("a/b.txt"))).toBe("hello ".repeat(100));
    expect(text(await reader.read("stored"))).toBe("raw");
    expect(await reader.read("missing")).toBeNull();
  });

  it("rejects bytes that are not an archive", async () => {
    await expect(openZip(new TextEncoder().encode("not a zip"))).rejects.toThrow();
  });
});
