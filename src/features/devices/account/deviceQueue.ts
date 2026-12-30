import { QueueError, MAX_ACCOUNT_FILE, type AccountDevice, type AccountPort, type DeviceTransfer, type QueueEvent, type QueueHost } from "./model";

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
  const deviceOf = (id: string) => snapshot.devices.find((device) => device.id === id);

  async function finish(id: string) {
    await port.removeRow(id);
    patchRow(id, null);
    const { [id]: _done, ...sources } = snapshot.sources;
    setSources(sources);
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
    let duplicate: boolean;
    try {
      ({ duplicate } = await host.save(row.file_name, bytes));
    } catch (error) {
      return refuse((error instanceof Error ? error.message : String(error)).slice(0, 300));
    }
    // In the library: from here on, repeating is harmless.
    await port.setState(row.id, "received");
    patchRow(row.id, { state: "received" });
    await port.removeFiles([row.id]).catch(() => undefined);
    emit({ type: "arrived", transfer: row, device: deviceOf(row.from_device), duplicate });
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
    const answer = await port.hello(host.own, first);
    if (!answer) {
      available = false;
      return;
    }
    started = true;
    const devices = answer.devices.filter((device) => device.id !== host.own.id);
    host.remember("devices", devices);
    change({ devices, transfers: answer.transfers });
    const waiting = new Set(answer.transfers.filter((row) => row.state !== "received").map((row) => row.id));
    const lost = files.filter((id) => !waiting.has(id));
    if (lost.length > 0) await port.removeFiles(lost).catch(() => undefined);

    for (const row of answer.transfers) {
      try {
        if (row.to_device === host.own.id && row.state === "ready") await receive(row);
        else if (row.from_device === host.own.id && row.state === "received") await acknowledge(row);
        else if (row.from_device === host.own.id && row.state === "uploading" && !uploading.has(row.id)) await resume(row);
      } catch (error) {
        // One book does not hold the others; it is tried again at the next look.
        console.warn("[devices]", row.id, error);
      }
    }
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    /** Whether there is someone to answer to soon. */
    busy: () => snapshot.devices.some((device) => device.connected) || snapshot.transfers.some((row) => row.state !== "failed"),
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
      const row = { id, from_device: host.own.id, to_device: device.id, action, title: book.title.slice(0, 500), file_name: fileName, size: bytes.byteLength, sha256: hash };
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
      const full: DeviceTransfer = { ...row, state: "uploading", error: null, created_at: new Date().toISOString() };
      change({ transfers: [...snapshot.transfers, full] });
      await upload(full, bytes);
    },
    async cancel(id: string) {
      await finish(id);
      await port.removeFiles([id]).catch(() => undefined);
    },
    async retry(id: string) {
      const row = snapshot.transfers.find((item) => item.id === id);
      if (!row) return;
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
      const files = snapshot.transfers.filter((row) => row.to_device === id).map((row) => row.id);
      await port.forget(id);
      change({ devices: snapshot.devices.filter((device) => device.id !== id), transfers: snapshot.transfers.filter((row) => row.to_device !== id) });
      host.remember("devices", snapshot.devices);
      if (files.length > 0) await port.removeFiles(files).catch(() => undefined);
    },
    /** This installation leaves the account. */
    leave: () => port.forget(host.own.id),
  };
}

export type DeviceQueue = ReturnType<typeof createDeviceQueue>;
