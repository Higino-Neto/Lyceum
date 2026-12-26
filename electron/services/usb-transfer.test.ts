// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lyceum-usb-"));
const library = path.join(root, "library");
const documents = path.join(root, "volumes", "Kindle", "documents");

vi.mock("electron", () => ({ default: { app: { getPath: () => root } }, app: { getPath: () => root } }));
vi.mock("../app/main-window", () => ({ sendToMainWindow: vi.fn() }));
vi.mock("../workers/processingClient", () => ({}));
vi.mock("./linux-mtp", async (original) => ({ ...await original<object>(), ensureLinuxMtpEreadersMounted: async () => [] }));
vi.mock("./library-files", () => ({ existingLibraryFolder: (folder: string | null) => (folder === "nowhere" ? null : library) }));

const { announceUsbChange, listUsbBooks } = await import("./usb-devices");
const { bringBooksFromDevice, libraryFileName } = await import("./usb-transfer");

const titles = async (search?: string) => (await listUsbBooks({ search, sort: "title" })).items.map((book) => book.title);

beforeAll(() => { process.env.LYCEUM_VOLUMES = path.join(root, "volumes"); });
afterAll(() => {
  delete process.env.LYCEUM_VOLUMES;
  fs.rmSync(root, { recursive: true, force: true });
});
beforeEach(() => {
  fs.rmSync(path.join(root, "volumes"), { recursive: true, force: true });
  fs.rmSync(library, { recursive: true, force: true });
  fs.mkdirSync(library, { recursive: true });
  fs.mkdirSync(documents, { recursive: true });
  fs.mkdirSync(path.join(root, "volumes", "Kindle", "system"));
  fs.writeFileSync(path.join(documents, "Machado de Assis - Memórias Póstumas.txt"), "um");
  fs.writeFileSync(path.join(documents, "Clarice Lispector - A Hora da Estrela.txt"), "dois");
  announceUsbChange();
});

describe("books of a device", () => {
  it("are found without accents and with typing mistakes", async () => {
    expect(await titles("memorias postumas")).toEqual(["Memórias Póstumas"]);
    expect(await titles("clarise estrela")).toEqual(["A Hora da Estrela"]);
    expect(await titles("dostoievski")).toEqual([]);
  });

  it("are not looked for again at every search", async () => {
    await titles();
    const walk = vi.spyOn(fs, "readdirSync");
    await titles("hora");
    expect((await listUsbBooks({ countOnly: true })).total).toBe(2);
    expect(walk).not.toHaveBeenCalled();
    walk.mockRestore();
  });

  it("are copied to the library, or moved to it", async () => {
    const [first, second] = (await listUsbBooks({ sort: "title" })).items;
    expect(await bringBooksFromDevice([first!.fileHash], null, "copy")).toMatchObject({ success: true, kept: 0 });
    expect(fs.existsSync(first!.filePath)).toBe(true);
    expect(await bringBooksFromDevice([second!.fileHash], null, "move")).toMatchObject({ success: true, kept: 0 });
    expect(fs.existsSync(second!.filePath)).toBe(false);
    expect(fs.readdirSync(library).sort()).toEqual([first!.fileName, second!.fileName].sort());
    expect(await titles()).toEqual([first!.title]);
  });

  it("stay where they are when they cannot be brought", async () => {
    const [book] = (await listUsbBooks({ sort: "title" })).items;
    expect((await bringBooksFromDevice([book!.fileHash], "nowhere", "move")).success).toBe(false);
    expect((await bringBooksFromDevice(["usb:unknown"], null, "move")).errors).toHaveLength(1);
    expect(fs.existsSync(book!.filePath)).toBe(true);
  });

  it("lose the marks their names have on a Kindle", () => {
    expect(libraryFileName("Autor - Livro [kf8-tbs-20260627-0a1b2c3d].azw3")).toBe("Autor - Livro.azw3");
    expect(libraryFileName("Livro_B00ABCDEFG.kfx")).toBe("Livro.kfx");
    expect(libraryFileName("Livro [2ª edição].epub")).toBe("Livro [2ª edição].epub");
  });
});
