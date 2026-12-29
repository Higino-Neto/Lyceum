// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { readBookMetadataFromFile, setBookCoverInFile } from "../../src/lib/lyceum/metadata/fileMetadata";
import { writeBookMetadataSafely } from "../../src/lib/lyceum/metadata/safeWrite";
import { buildAzw3 } from "../../src/lib/lyceum/mobi/azw3Writer";
import { inspectKindleBook } from "./kindle-book-inspector";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lyceum-device-test-"));
const kindle = path.join(root, "volumes", "Kindle");
const file = path.join(kindle, "documents", "Livro.azw3");
const thumbnails = path.join(kindle, "system", "thumbnails");
const backups = path.join(root, "backups");

vi.mock("electron", () => ({ default: { app: { getPath: () => root } }, app: { getPath: () => root } }));
vi.mock("../app/main-window", () => ({ sendToMainWindow: vi.fn() }));
vi.mock("../local-database", () => ({ getDocumentByHash: () => undefined }));
vi.mock("./linux-mtp", async (original) => ({ ...await original<object>(), ensureLinuxMtpEreadersMounted: async () => [] }));
vi.mock("../workers/processingClient", () => ({
  inspectKindleBookInWorker: (input: Parameters<typeof inspectKindleBook>[0]) => inspectKindleBook(input),
  writeBookMetadataInWorker: async (input: { filePath: string; fileType: string; metadata: object; backupPath: string }) =>
    ({ fileResult: await writeBookMetadataSafely(input.filePath, input.fileType, input.metadata, input.backupPath) }),
  applyBookCoverInWorker: async (input: { filePath: string; fileType: string; imagePath: string }) =>
    ({ fileResult: await setBookCoverInFile(input.filePath, input.fileType, input.imagePath, await readBookMetadataFromFile(input.filePath, input.fileType)) }),
}));

const { listUsbBooks } = await import("./usb-devices");
const { createDeviceBooks, isProtectedKindleFile } = await import("./device-books");
const device = createDeviceBooks({ backupFolder: backups, thumbnailsFolder: () => path.join(root, "thumbnails") });
const onDevice = async () => (await listUsbBooks({})).items[0]!;

beforeAll(() => {
  process.env.LYCEUM_VOLUMES = path.join(root, "volumes");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.mkdirSync(thumbnails, { recursive: true });
  const book = buildAzw3({
    metadata: { title: "Sem capa", author: "Autor", language: "pt-BR", asin: "ASIN1" },
    textual: { toc: [], assets: [], styles: [], chapters: [{ id: "c1", chapter: "c1", title: "Um", href: "text/c1.xhtml", xhtml: '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Um</title></head><body><p>Era uma vez.</p></body></html>' }] },
  } as unknown as Parameters<typeof buildAzw3>[0]);
  fs.writeFileSync(file, Buffer.from(book.buffer));
});
afterAll(() => {
  delete process.env.LYCEUM_VOLUMES;
  fs.rmSync(root, { recursive: true, force: true });
});

describe("books changed on a Kindle", () => {
  it("get their data in the file, keep their identity, and can go back", async () => {
    const book = await onDevice();
    const saved = await device.save([{ fileHash: book.fileHash, patch: { title: "Novo título", series: "Não cabe" } }]);
    expect(saved.items[0]).toMatchObject({ from: book.fileHash, outcome: "written" });
    const now = await onDevice();
    expect(now).toMatchObject({ title: "Novo título", author: "Autor", asin: "ASIN1", fileHash: saved.items[0]!.fileHash });
    expect(fs.readdirSync(path.dirname(file))).toEqual(["Livro.azw3"]);
    expect(fs.readdirSync(backups)).toHaveLength(1);

    await device.undo(saved.batchId);
    expect((await onDevice()).title).toBe("Sem capa");
    expect(device.undo("of-the-library")).toBeNull();
  });

  it("get a cover in the book and in the library of the Kindle", async () => {
    const image = path.join(root, "cover.png");
    await sharp({ create: { width: 600, height: 900, channels: 3, background: "#884422" } }).png().toFile(image);
    const answer = await device.setCover((await onDevice()).fileHash, image, "replace");
    expect(answer).toMatchObject({ success: true, inFile: true, fileHash: (await onDevice()).fileHash });
    expect(fs.readdirSync(thumbnails)).toEqual([expect.stringMatching(/^thumbnail_ASIN1_\w+_portrait\.jpg$/)]);
    expect((await onDevice()).thumbnailPath).toBeTruthy();
  });

  it("are left alone when they are protected", async () => {
    const bytes = fs.readFileSync(file);
    bytes.writeUInt16BE(2, bytes.readUInt32BE(78) + 12);
    fs.writeFileSync(file, bytes);
    expect(isProtectedKindleFile(file)).toBe(true);
    const saved = await device.save([{ fileHash: (await onDevice()).fileHash, patch: { title: "Outro" } }]);
    expect(saved.items[0]).toMatchObject({ outcome: "library", warnings: [expect.stringContaining("DRM")] });
    expect(fs.readFileSync(file).equals(bytes)).toBe(true);
  });
});
