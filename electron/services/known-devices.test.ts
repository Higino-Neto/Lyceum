// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lyceum-devices-"));
const volumes = path.join(root, "volumes");
const userData = path.join(root, "profile");

vi.mock("electron", () => ({ default: { app: { getPath: () => userData } }, app: { getPath: () => userData } }));
vi.mock("../app/main-window", () => ({ sendToMainWindow: vi.fn() }));
vi.mock("../workers/processingClient", () => ({}));
vi.mock("./linux-mtp", async (original) => ({ ...await original<object>(), ensureLinuxMtpEreadersMounted: async () => [] }));

process.env.LYCEUM_VOLUMES = volumes;
let usb: typeof import("./usb-devices");
let memory: typeof import("./known-devices");

/** A pretend e-reader; `serial` is what tells it from the others. */
function plug(folder: string, serial: string, books: string[], marker = "system") {
  const at = path.join(volumes, folder);
  fs.mkdirSync(path.join(at, "documents"), { recursive: true });
  fs.mkdirSync(path.join(at, marker), { recursive: true });
  fs.writeFileSync(path.join(at, ".lyceum-device"), serial);
  for (const book of books) fs.writeFileSync(path.join(at, "documents", `${book}.txt`), book);
}
const unplug = (folder: string) => fs.rmSync(path.join(volumes, folder), { recursive: true, force: true });
const look = async () => {
  usb.announceUsbChange();
  await usb.listUsbBooks();
  return usb.listDevices();
};
const booksOf = async (deviceId: string) => (await usb.listUsbBooks({ deviceId, sort: "title" })).items.map((book) => book.title);
/** The app closed and opened again. */
async function restart() {
  vi.resetModules();
  usb = await import("./usb-devices");
  memory = await import("./known-devices");
}

beforeEach(async () => {
  for (const folder of [volumes, userData]) {
    fs.rmSync(folder, { recursive: true, force: true });
    fs.mkdirSync(folder, { recursive: true });
  }
  await restart();
});
afterAll(() => {
  delete process.env.LYCEUM_VOLUMES;
  fs.rmSync(root, { recursive: true, force: true });
});

describe("known devices", () => {
  it("are told apart, each with its own books", async () => {
    plug("Kindle", "one", ["Dom Casmurro"]);
    plug("Kindle1", "two", ["Iracema", "Senhora"]);
    const devices = await look();
    expect(devices.map(({ name, bookCount, connected }) => ({ name, bookCount, connected }))).toEqual([
      { name: "Kindle", bookCount: 1, connected: true },
      { name: "Kindle 2", bookCount: 2, connected: true },
    ]);
    expect(await booksOf(devices[0]!.id)).toEqual(["Dom Casmurro"]);
    expect(await booksOf(devices[1]!.id)).toEqual(["Iracema", "Senhora"]);
    expect((await usb.listUsbBooks()).total).toBe(3);
    expect((await usb.listUsbBooks({ deviceId: devices[1]!.id, countOnly: true })).total).toBe(2);
  });

  it("keep their name in another folder, after a restart", async () => {
    plug("Kindle", "one", ["Dom Casmurro"]);
    const [device] = await look();
    expect(memory.renameDevice(device!.id, "  Paperwhite da sala ")).toBe(true);
    unplug("Kindle");
    await restart();
    plug("KINDLE_7", "one", ["Dom Casmurro"]);
    expect(await look()).toMatchObject([{ id: device!.id, name: "Paperwhite da sala", connected: true, sendId: `fs:${device!.id}` }]);
  });

  it("stay with their last books when unplugged", async () => {
    plug("Kindle", "one", ["Dom Casmurro", "Iracema"]);
    const [device] = await look();
    unplug("Kindle");
    expect(await look()).toMatchObject([{ id: device!.id, connected: false, sendId: null, bookCount: 2 }]);
    expect(await booksOf(device!.id)).toEqual(["Dom Casmurro", "Iracema"]);
    expect((await usb.listUsbBooks()).total).toBe(0);
    expect((await usb.listUsbBooks({ deviceId: device!.id, search: "iracena" })).total).toBe(1);
  });

  it("are forgotten until they are plugged in again", async () => {
    plug("Kindle", "one", ["Dom Casmurro"]);
    const [device] = await look();
    expect(memory.forgetDevice(device!.id)).toBe(true);
    expect(await look()).toEqual([]);
    // Other parts of the app look too, and must not bring it back.
    expect(usb.scanUsbDevices()).toEqual([]);
    expect(await look()).toEqual([]);
    expect(fs.readdirSync(path.join(volumes, "Kindle", "documents"))).toHaveLength(1);
    unplug("Kindle");
    expect(await look()).toEqual([]);
    plug("Kindle", "one", ["Dom Casmurro"]);
    expect(await look()).toMatchObject([{ name: "Kindle", connected: true }]);
  });

  it("come back when they were forgotten while unplugged", async () => {
    plug("Kindle", "one", ["Dom Casmurro"]);
    const [device] = await look();
    unplug("Kindle");
    await look();
    memory.forgetDevice(device!.id);
    plug("Kindle", "one", ["Dom Casmurro"]);
    expect(await look()).toMatchObject([{ id: device!.id, connected: true }]);
  });

  it("survive a damaged file, and refuse names and ids that are not theirs", async () => {
    fs.writeFileSync(path.join(userData, "known-devices.json"), "{");
    await restart();
    expect(memory.knownDevices()).toEqual([]);
    expect(memory.renameDevice("nobody", "X")).toBe(false);
    expect(memory.forgetDevice("../../app")).toBe(false);
    expect(memory.lastBooks("../../app")).toEqual([]);
  });
});
