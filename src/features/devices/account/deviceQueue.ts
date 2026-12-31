import { QueueError, MAX_ACCOUNT_FILE, type AccountDevice, type AccountPort, type BookPlace, type DeviceTransfer, type QueueEvent, type QueueHost, type ShelfBook } from "./model";

export interface QueueSnapshot {
  /** The other devices of the account. */
  devices: AccountDevice[];
  /** Everything waiting in the account, and what failed. */
  transfers: DeviceTransfer[];
  /** The book of the library each transfer sent from here came from. */
  sources: Record<string, string>;
}

const NOTHING: QueueSnapshot = { devices: [], transfers: [], sources: {} };
/** A damaged file is asked for again before giving up on it. */
const TRIES = 3;

export async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Books going from one device of the account to another. The row on the server
 * is the truth: whatever stops halfway goes on from it, here or after the app
 * is opened again, and "received" is only said by who received.
 */
export function createDeviceQueue(port: AccountPort, host: QueueHost, emit: (event: QueueEvent) => void) {
  let snapshot: QueueSnapshot = {
    ...NOTHING,
    // Without a connection the devices are still there, only out of reach.
    devices: (host.recall<AccountDevice[]>("devices") ?? []).map((device) => ({ ...device, connected: false })),
    sources: host.recall<Record<string, string>>("sources") ?? {},
  };
  const listeners = new Set<() => void>();
  const uploading = new Set<string>();
  const damaged = new Map<string, number>();
  let available = true;
  let started = false;
  let running: Promise<void> | null = null;
  let again = false;

  const change = (patch: Partial<QueueSnapshot>) => {
    snapshot = { ...snapshot, ...patch };
    for (const listener of listeners) listener();
  };
  const patchRow = (id: string, patch: Partial<DeviceTransfer> | null) => change({
    transfers: snapshot.transfers.flatMap((row) => (row.id !== id ? [row] : patch ? [{ ...row, ...patch }] : [])),
  });
  const setSources = (sources: Record<string, string>) => {
    host.remember("sources", sources);
    change({ sources });
  };
  const placeOf = (id: string) => (host.recall<Record<string, BookPlace>>("places") ?? {})[id];
  const setPlace = (id: string, place: BookPlace | null) => {
    const { [id]: _old, ...places } = host.recall<Record<string, BookPlace>>("places") ?? {};
    host.remember("places", place ? { ...places, [id]: place } : places);
  };
  const deviceOf = (id: string) => snapshot.devices.find((device) => device.id === id);

  async function finish(id: string) {
    await port.removeRow(id);
    patchRow(id, null);
    const { [id]: _done, ...sources } = snapshot.sources;
    setSources(sources);
    setPlace(id, null);
  }

  async function upload(row: DeviceTransfer, bytes: Uint8Array) {
    uploading.add(row.id);
    try {
      await port.upload(row.id, bytes);
      await port.setState(row.id, "ready");
      patchRow(row.id, { state: "ready" });
    } finally {
      uploading.delete(row.id);
    }
  }

  /** An upload that was cut: the app was closed, or there was no connection. */
  async function resume(row: DeviceTransfer) {
    const fileHash = snapshot.sources[row.id];
    const file = fileHash ? await host.read(fileHash).catch(() => null) : null;
    if (!file || await sha256(file.bytes) !== row.sha256) {
      await port.setState(row.id, "failed", "source-gone");
      patchRow(row.id, { state: "failed", error: "source-gone" });
      return;
    }
    await upload(row, file.bytes);
  }

  /** Another device wants a book of this one. */
  async function answer(row: DeviceTransfer) {
    const refuse = async (error: string) => {
      await port.setState(row.id, "failed", error);
      patchRow(row.id, { state: "failed", error });
    };
    // Whoever stopped sharing the list does not hand over what is in it.
    if (!row.source || !await host.ownShelf(null)) return refuse("source-gone");
    const file = await host.read(row.source).catch((error: unknown) => (error instanceof QueueError && error.code === "too-large" ? "too-large" as const : null));
    if (!file) return refuse("source-gone");
    if (file === "too-large" || file.bytes.byteLength > MAX_ACCOUNT_FILE) return refuse("too-large");
    const offered = { file_name: file.fileName, size: file.bytes.byteLength, sha256: await sha256(file.bytes) };
    setSources({ ...snapshot.sources, [row.id]: row.source });
    try {
      await port.offer(row.id, offered);
    } catch (error) {
      // It goes on being asked for: there will be room when the others arrive.
      if (error instanceof QueueError && error.code === "queue-full") return;
      throw error;
    }
    const next: DeviceTransfer = { ...row, ...offered, state: "uploading" };
    patchRow(row.id, next);
    await upload(next, file.bytes);
  }

  /** The lists of books: this one's to the account, and the others' to here. */
  async function shareShelves(ownTag: string | null, devices: AccountDevice[]) {
    const own = await host.ownShelf(ownTag);
    if (own?.books) await port.shareShelf(host.own.id, { tag: own.tag, books: own.books });
    else if (!own && ownTag) await port.shareShelf(host.own.id, null);
    for (const id of await host.followShelves(devices.map((device) => ({ id: device.id, tag: device.shelf_tag ?? null })))) {
      const shelf = await port.readShelf(id);
      if (shelf) await host.keepShelf(id, shelf);
    }
  }

  async function receive(row: DeviceTransfer) {
    const bytes = await port.download(row.id);
    const refuse = async (error: string) => {
      await port.setState(row.id, "failed", error);
      patchRow(row.id, { state: "failed", error });
      emit({ type: "refused", transfer: row, device: deviceOf(row.from_device) });
    };
    if (!bytes) return refuse("file-gone");
    if (bytes.byteLength !== row.size || await sha256(bytes) !== row.sha256) {
      const tries = (damaged.get(row.id) ?? 0) + 1;
      damaged.set(row.id, tries);
      if (tries >= TRIES) await refuse("damaged");
      return;
    }
    const place = placeOf(row.id);
    let saved: Awaited<ReturnType<QueueHost["save"]>>;
    try {
      saved = await host.save(row.file_name, bytes, place);
    } catch (error) {
      return refuse((error instanceof Error ? error.message : String(error)).slice(0, 300));
    }
    // In the library: from here on, repeating is harmless.
    await port.setState(row.id, "received");
    patchRow(row.id, { state: "received" });
    await port.removeFiles([row.id]).catch(() => undefined);
    emit({ type: "arrived", transfer: row, device: deviceOf(row.from_device), duplicate: saved.duplicate, place, filePath: saved.filePath });
    setPlace(row.id, null);
  }

  async function acknowledge(row: DeviceTransfer) {
    const fileHash = snapshot.sources[row.id];
    // Only now, that the other device has it, does the original leave.
    const trashed = row.action === "move" && fileHash ? await host.trash(fileHash) : false;
    await finish(row.id);
    emit({ type: "delivered", transfer: row, device: deviceOf(row.to_device), kept: row.action === "move" && !trashed });
  }

  async function look() {
    const first = !started;
    // Asked before the rows, so a file sent meanwhile is never taken for a lost one.
    const files = first ? await port.listFiles().catch(() => []) : [];
    const answered = await port.hello(host.own, first);
    if (!answered) {
      available = false;
      return;
    }
    started = true;
    // A server without lists says nothing of them.
    const self = answered.devices.find((device) => device.id === host.own.id);
    const devices = answered.devices.filter((device) => device.id !== host.own.id);
    host.remember("devices", devices);
    change({ devices, transfers: answered.transfers });
    const waiting = new Set(answered.transfers.filter((row) => row.state !== "received").map((row) => row.id));
    const lost = files.filter((id) => !waiting.has(id));
    if (lost.length > 0) await port.removeFiles(lost).catch(() => undefined);

    for (const row of answered.transfers) {
      try {
        if (row.to_device === host.own.id && row.state === "ready") await receive(row);
        else if (row.from_device === host.own.id && row.state === "received") await acknowledge(row);
        else if (row.from_device === host.own.id && row.state === "asked") await answer(row);
        else if (row.from_device === host.own.id && row.state === "uploading" && !uploading.has(row.id)) await resume(row);
      } catch (error) {
        // One book does not hold the others; it is tried again at the next look.
        console.warn("[devices]", row.id, error);
      }
    }
    if (self?.shelf_tag !== undefined) await shareShelves(self.shelf_tag, devices).catch((error: unknown) => console.warn("[devices] shelves", error));
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    /** How soon to look again: a book is moving between devices that are on, someone is there, or nobody is. */
    pace(): "moving" | "near" | "idle" {
      const on = new Set(snapshot.devices.filter((device) => device.connected).map((device) => device.id));
      if (snapshot.transfers.some((row) => row.state !== "failed" && (on.has(row.from_device) || on.has(row.to_device)))) return "moving";
      return on.size > 0 ? "near" : "idle";
    },
    look(): Promise<void> {
      if (!available) return Promise.resolve();
      if (running) {
        // What is running may have asked before what one now wants to see.
        again = true;
        return running;
      }
      running = (async () => {
        do {
          again = false;
          await look();
        } while (again);
      })().finally(() => { running = null; });
      return running;
    },
    /** Leaves one book in the queue of a device. */
    async send(device: AccountDevice, book: { fileHash: string; title: string }, action: "copy" | "move"): Promise<void> {
      const { fileName, bytes } = await host.read(book.fileHash);
      if (bytes.byteLength > MAX_ACCOUNT_FILE) throw new QueueError("too-large");
      const hash = await sha256(bytes);
      const waiting = snapshot.transfers.some((row) => row.to_device === device.id && row.sha256 === hash && (row.state === "uploading" || row.state === "ready"));
      if (waiting) return;
      const id = crypto.randomUUID();
      const row = { id, from_device: host.own.id, to_device: device.id, action, title: book.title.slice(0, 500), file_name: fileName, size: bytes.byteLength, sha256: hash, source: null, state: "uploading" as const };
      uploading.add(id);
      try {
        // Before the row, or a book cut right here could never go on.
        setSources({ ...snapshot.sources, [id]: book.fileHash });
        await port.create(row);
      } catch (error) {
        uploading.delete(id);
        const { [id]: _none, ...sources } = snapshot.sources;
        setSources(sources);
        throw error;
      }
      const full: DeviceTransfer = { ...row, error: null, created_at: new Date().toISOString() };
      change({ transfers: [...snapshot.transfers, full] });
      await upload(full, bytes);
    },
    /** Asks a device for one of its books; it sends it as soon as it is on. */
    async ask(device: AccountDevice, book: Pick<ShelfBook, "key" | "name" | "title" | "size">, action: "copy" | "move", place: BookPlace): Promise<void> {
      if (book.size > MAX_ACCOUNT_FILE) throw new QueueError("too-large");
      const waiting = snapshot.transfers.find((row) => row.from_device === device.id && row.to_device === host.own.id && row.source === book.key && row.state !== "received");
      if (waiting && waiting.state !== "failed") {
        setPlace(waiting.id, place);
        return;
      }
      if (waiting) await finish(waiting.id);
      const row = {
        id: crypto.randomUUID(), from_device: device.id, to_device: host.own.id, action, title: book.title.slice(0, 500),
        file_name: book.name.replace(/[/\\]/g, "_").slice(-255), size: Math.max(1, book.size), sha256: null, source: book.key, state: "asked" as const,
      };
      setPlace(row.id, place);
      try {
        await port.create(row);
      } catch (error) {
        setPlace(row.id, null);
        throw error;
      }
      change({ transfers: [...snapshot.transfers, { ...row, error: null, created_at: new Date().toISOString() }] });
    },
    async cancel(id: string) {
      await finish(id);
      await port.removeFiles([id]).catch(() => undefined);
    },
    async retry(id: string) {
      const row = snapshot.transfers.find((item) => item.id === id);
      if (!row) return;
      if (row.source && row.to_device === host.own.id) {
        await port.removeFiles([id]);
        await port.setState(id, "asked", null);
        patchRow(id, { state: "asked", error: null });
        return;
      }
      // What is there may be what arrived damaged.
      if (row.from_device === host.own.id) await port.removeFiles([id]);
      await port.setState(id, "uploading", null);
      patchRow(id, { state: "uploading", error: null });
      if (row.from_device === host.own.id) await resume({ ...row, state: "uploading", error: null });
    },
    async rename(id: string, name: string) {
      change({ devices: snapshot.devices.map((device) => (device.id === id ? { ...device, name } : device)) });
      await port.rename(id, name);
    },
    async forget(id: string) {
      const files = snapshot.transfers.filter((row) => row.to_device === id || (row.from_device === id && row.state === "asked")).map((row) => row.id);
      // What was asked of it will not come; what it already sent does.
      for (const row of snapshot.transfers) if (row.from_device === id && row.state === "asked") await port.removeRow(row.id);
      await port.forget(id);
      change({ devices: snapshot.devices.filter((device) => device.id !== id), transfers: snapshot.transfers.filter((row) => !files.includes(row.id)) });
      await host.followShelves(snapshot.devices.map((device) => ({ id: device.id, tag: device.shelf_tag ?? null }))).catch(() => undefined);
      host.remember("devices", snapshot.devices);
      if (files.length > 0) await port.removeFiles(files).catch(() => undefined);
    },
  };
}

export type DeviceQueue = ReturnType<typeof createDeviceQueue>;
