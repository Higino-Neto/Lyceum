import { beforeEach, describe, expect, it, vi } from "vitest";
import { createDeviceQueue, sha256 } from "../features/devices/account/deviceQueue";
import { MAX_ACCOUNT_FILE, type AccountDevice, type AccountPort, type DeviceTransfer, type QueueEvent, type QueueHost } from "../features/devices/account/model";

/** An account in memory, with a connection that can be cut. */
function createAccount() {
  const devices = new Map<string, AccountDevice>();
  const rows = new Map<string, DeviceTransfer>();
  const files = new Map<string, Uint8Array>();
  const net = { cut: null as string | null };
  const line = (what: string) => { if (net.cut === what || net.cut === "all") throw new Error(`cut at ${what}`); };
  const port: AccountPort = {
    async hello(own, start) {
      line("hello");
      if (devices.has(own.id) || start) devices.set(own.id, { id: own.id, name: devices.get(own.id)?.name ?? own.name, kind: own.kind, accepts: own.accepts, last_seen: new Date().toISOString(), connected: true });
      return { devices: [...devices.values()], transfers: [...rows.values()].map((row) => ({ ...row })) };
    },
    async create(row) { line("create"); rows.set(row.id, { ...row, state: "uploading", error: null, created_at: "" }); },
    async setState(id, state, error = null) { line(`state:${state}`); rows.set(id, { ...rows.get(id)!, state, error }); },
    async removeRow(id) { line("removeRow"); rows.delete(id); },
    async upload(id, bytes) { line("upload"); if (!files.has(id)) files.set(id, bytes); },
    async download(id) { line("download"); return files.get(id) ?? null; },
    async listFiles() { return [...files.keys()]; },
    async removeFiles(ids) { line("removeFiles"); for (const id of ids) files.delete(id); },
    async rename(id, name) { devices.set(id, { ...devices.get(id)!, name }); },
    async forget(id) { devices.delete(id); for (const [key, row] of rows) if (row.to_device === id) rows.delete(key); },
  };
  return { port, devices, rows, files, net };
}

function createDevice(account: ReturnType<typeof createAccount>, id: string, library: Record<string, string> = {}) {
  const books = new Map<string, Uint8Array>(Object.entries(library).map(([name, text]) => [name, new TextEncoder().encode(text)]));
  const kept = new Map<string, string>();
  const events: QueueEvent[] = [];
  const host: QueueHost = {
    own: { id, name: id, kind: "computer", platform: "", version: "", accepts: [] },
    async read(hash) { const bytes = books.get(hash); if (!bytes) throw new Error("gone"); return { fileName: hash, bytes }; },
    async save(name, bytes) { const duplicate = books.has(name); books.set(name, bytes); return { duplicate }; },
    trash: vi.fn(async (hash: string) => books.delete(hash)),
    remember: (key, value) => void kept.set(key, JSON.stringify(value)),
    recall: (key) => JSON.parse(kept.get(key) ?? "null"),
  };
  const open = () => createDeviceQueue(account.port, host, (event) => events.push(event));
  return { books, host, events, open, queue: open() };
}

let account: ReturnType<typeof createAccount>;
const target = (id: string) => account.devices.get(id)!;
const book = (fileHash: string) => ({ fileHash, title: fileHash });
beforeEach(() => {
  account = createAccount();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("books between the devices of an account", () => {
  it("go only to the one chosen, and leave nothing behind", async () => {
    const [pc, phone, other] = [createDevice(account, "pc", { "a.epub": "one" }), createDevice(account, "phone"), createDevice(account, "other")];
    for (const device of [phone, other, pc]) await device.queue.look();
    await pc.queue.send(target("phone"), book("a.epub"), "copy");
    await other.queue.look();
    expect(other.books.size).toBe(0);
    expect(pc.events).toEqual([]);
    await phone.queue.look();
    expect([...phone.books.keys()]).toEqual(["a.epub"]);
    await pc.queue.look();
    expect(pc.events).toMatchObject([{ type: "delivered", kept: false }]);
    expect([account.rows.size, account.files.size, pc.books.size]).toEqual([0, 0, 1]);
  });

  it("wait for a device that is closed, once each", async () => {
    const [pc, phone] = [createDevice(account, "pc", { "a.epub": "one" }), createDevice(account, "phone")];
    await phone.queue.look();
    await pc.queue.look();
    await pc.queue.send(target("phone"), book("a.epub"), "copy");
    await pc.queue.send(target("phone"), book("a.epub"), "copy");
    expect(account.rows.size).toBe(1);
    await phone.open().look();
    expect(phone.books.size).toBe(1);
  });

  it("are only trashed when moved and received", async () => {
    const [pc, phone] = [createDevice(account, "pc", { "a.epub": "one" }), createDevice(account, "phone")];
    await phone.queue.look();
    await pc.queue.look();
    await pc.queue.send(target("phone"), book("a.epub"), "move");
    await pc.queue.look();
    expect(pc.books.size).toBe(1);
    await phone.queue.look();
    await pc.queue.look();
    expect(pc.books.size).toBe(0);
  });

  it.each(["upload", "state:ready"])("go on after a cut at %s, even with the app closed", async (step) => {
    const [pc, phone] = [createDevice(account, "pc", { "a.epub": "one" }), createDevice(account, "phone")];
    await phone.queue.look();
    await pc.queue.look();
    account.net.cut = step;
    await expect(pc.queue.send(target("phone"), book("a.epub"), "copy")).rejects.toThrow();
    account.net.cut = null;
    await phone.queue.look();
    expect(phone.books.size).toBe(0);
    await pc.open().look();
    await phone.queue.look();
    expect(phone.books.size).toBe(1);
  });

  it.each(["download", "state:received", "removeFiles"])("arrive after a cut at %s", async (step) => {
    const [pc, phone] = [createDevice(account, "pc", { "a.epub": "one" }), createDevice(account, "phone")];
    await phone.queue.look();
    await pc.queue.look();
    await pc.queue.send(target("phone"), book("a.epub"), "move");
    account.net.cut = step;
    await phone.queue.look();
    account.net.cut = null;
    await phone.open().look();
    await pc.open().look();
    expect([phone.books.size, pc.books.size, account.rows.size]).toEqual([1, 0, 0]);
    // A file left behind goes when any device is opened.
    await phone.open().look();
    expect(account.files.size).toBe(0);
  });

  it("are refused when they arrive damaged, and can be sent again", async () => {
    const [pc, phone] = [createDevice(account, "pc", { "a.epub": "one" }), createDevice(account, "phone")];
    await phone.queue.look();
    await pc.queue.look();
    await pc.queue.send(target("phone"), book("a.epub"), "move");
    const [id] = [...account.files.keys()];
    account.files.set(id!, new Uint8Array(3));
    for (let time = 0; time < 3; time += 1) await phone.queue.look();
    expect(account.rows.get(id!)).toMatchObject({ state: "failed", error: "damaged" });
    await pc.queue.look();
    expect([phone.books.size, pc.books.size]).toEqual([0, 1]);
    await pc.queue.retry(id!);
    await phone.queue.look();
    expect(phone.books.size).toBe(1);
  });

  it("over the limit never leave", async () => {
    const [pc, phone] = [createDevice(account, "pc"), createDevice(account, "phone")];
    pc.books.set("big.pdf", new Uint8Array(MAX_ACCOUNT_FILE + 1));
    await phone.queue.look();
    await pc.queue.look();
    await expect(pc.queue.send(target("phone"), book("big.pdf"), "copy")).rejects.toMatchObject({ code: "too-large" });
    expect(account.rows.size).toBe(0);
  });

  it("can be taken back, and go with a device that is forgotten", async () => {
    const [pc, phone] = [createDevice(account, "pc", { a: "one", b: "two" }), createDevice(account, "phone")];
    await phone.queue.look();
    await pc.queue.look();
    await pc.queue.send(target("phone"), book("a"), "copy");
    await pc.queue.cancel(pc.queue.getSnapshot().transfers[0]!.id);
    expect([account.rows.size, account.files.size]).toEqual([0, 0]);
    await pc.queue.send(target("phone"), book("b"), "copy");
    await pc.queue.forget("phone");
    expect([account.rows.size, account.files.size, pc.queue.getSnapshot().devices.length]).toEqual([0, 0, 0]);
    // Open, it stays out; opened again, it is back.
    await phone.queue.look();
    expect(account.devices.has("phone")).toBe(false);
    await phone.open().look();
    expect(account.devices.has("phone")).toBe(true);
  });

  it("keeps the devices in sight without a connection", async () => {
    const [pc, phone] = [createDevice(account, "pc"), createDevice(account, "phone")];
    await phone.queue.look();
    await pc.queue.look();
    account.net.cut = "all";
    const again = pc.open();
    await expect(again.look()).rejects.toThrow();
    expect(again.getSnapshot().devices).toMatchObject([{ id: "phone", connected: false }]);
  });

  it("sees what came while it was looking", async () => {
    const [pc, phone] = [createDevice(account, "pc", { a: "one" }), createDevice(account, "phone")];
    await phone.queue.look();
    await pc.queue.look();
    const first = phone.queue.look();
    await pc.queue.send(target("phone"), book("a"), "copy");
    void phone.queue.look();
    await first;
    await phone.queue.look();
    expect(phone.books.size).toBe(1);
  });

  it("reads the same digest as everyone", async () => {
    expect(await sha256(new TextEncoder().encode("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});
