// @vitest-environment node

import { describe, expect, it, vi } from "vitest";
import { pathToFileURL } from "node:url";
import { buildLinuxFileClipboardPayload, writeLinuxFileClipboard } from "./linux-file-clipboard";

describe("Linux file clipboard", () => {
  it("uses the GNOME file-copy clipboard format", () => {
    const payload = buildLinuxFileClipboardPayload(
      ["/home/alice/Books/Um livro.epub", "/home/alice/Books/capa #1.pdf"],
      "ubuntu:GNOME",
    );

    expect(payload.format).toBe("x-special/gnome-copied-files");
    expect(payload.data.toString("utf8")).toBe([
      "copy",
      pathToFileURL("/home/alice/Books/Um livro.epub").href,
      pathToFileURL("/home/alice/Books/capa #1.pdf").href,
      "",
    ].join("\r\n").replace("copy\r\n", "copy\n"));
  });

  it("uses the standard URI list format on KDE", () => {
    const payload = buildLinuxFileClipboardPayload(["/home/alice/book.pdf"], "KDE");
    expect(payload.format).toBe("text/uri-list");
    expect(payload.data.toString("utf8")).toBe(`${pathToFileURL("/home/alice/book.pdf").href}\r\n`);
  });
});

describe("writeLinuxFileClipboard", () => {
  const payload = buildLinuxFileClipboardPayload(["/home/alice/book.pdf"], "GNOME");

  it("uses writeBuffer on the Legacy Electron 22 clipboard", async () => {
    const writeBuffer = vi.fn();
    const write = vi.fn();
    await writeLinuxFileClipboard({ writeBuffer, write }, payload);
    expect(writeBuffer).toHaveBeenCalledWith("x-special/gnome-copied-files", payload.data);
    expect(write).not.toHaveBeenCalled();
  });

  it("writes the raw OS format through ClipboardItem on Electron 44+", async () => {
    class FakeClipboardItem {
      constructor(readonly items: Record<string, string | Blob>) {}
    }
    const write = vi.fn().mockResolvedValue(undefined);
    await writeLinuxFileClipboard({ write }, payload, FakeClipboardItem);
    const [[items]] = write.mock.calls as [[FakeClipboardItem[]]];
    const blob = items[0].items['electron application/osclipboard;format="x-special/gnome-copied-files"'] as Blob;
    expect(Buffer.from(await blob.arrayBuffer()).toString("utf8")).toBe(payload.data.toString("utf8"));
  });

  it("fails clearly when no file clipboard API exists", async () => {
    await expect(writeLinuxFileClipboard({}, payload)).rejects.toThrow("no clipboard API");
  });
});
