import { useEffect, useSyncExternalStore } from "react";
import toast from "react-hot-toast";
import { translate } from "../../../i18n";
import type { LibraryDevice } from "../../../types/DeviceTypes";
import { listedIn, prepareGoodbye, sayGoodbye, setListedIn } from "./farewell";
import { createDeviceQueue, type DeviceQueue, type QueueSnapshot } from "./deviceQueue";
import { parseAccountBook, QueueError, type AccountDevice, type BookPlace, type DeviceTransfer, type QueueEvent, type QueueHost } from "./model";
import { createSupabasePort } from "./supabasePort";

/** A book is on its way, and both devices are on. */
const NOW_MS = 4_000;
/** Someone is there to answer. */
const SOON_MS = 10_000;
/** Nobody is; often enough to be seen as connected. */
const LATER_MS = 60_000;
const ID_KEY = "lyceum:device-uuid";
const PREFIX = "account:";
const EMPTY: QueueSnapshot = { devices: [], transfers: [], sources: {} };

let queue: DeviceQueue | null = null;
const waiting = new Set<() => void>();

function useQueueSnapshot(): QueueSnapshot {
  return useSyncExternalStore(
    (listener) => {
      waiting.add(listener);
      return () => { waiting.delete(listener); };
    },
    () => queue?.getSnapshot() ?? EMPTY,
  );
}
const announce = () => { for (const listener of waiting) listener(); };

function ownId(): string {
  const kept = localStorage.getItem(ID_KEY);
  if (kept) return kept;
  const id = crypto.randomUUID();
  localStorage.setItem(ID_KEY, id);
  return id;
}

async function thisComputer(userId: string): Promise<QueueHost> {
  const { name, platform, version, accepts } = await window.api.getThisDevice();
  const keyOf = (key: string) => `lyceum:device-queue:${userId}:${key}`;
  return {
    own: { id: ownId(), name, kind: "computer", platform, version, accepts },
    async read(fileHash) {
      const result = await window.api.deviceSyncReadBook(fileHash);
      if ("error" in result) throw new QueueError(result.error === "FILE_TOO_LARGE" ? "too-large" : "file-not-found");
      return result;
    },
    async save(fileName, bytes, place) {
      const result = await window.api.deviceSyncSaveBook(fileName, bytes, place?.folder ?? null);
      if ("error" in result) throw new Error(result.error);
      return result;
    },
    ownShelf: async (known) => (sharesShelf() ? window.api.deviceSyncOwnShelf(known) : null),
    followShelves: (devices) => window.api.deviceSyncFollowShelves(devices),
    keepShelf: (deviceId, { tag, books }) => window.api.deviceSyncKeepShelf(deviceId, tag, books),
    trash: (fileHash) => window.api.trashSentBook(fileHash),
    remember: (key, value) => localStorage.setItem(keyOf(key), JSON.stringify(value)),
    recall(key) {
      try {
        return JSON.parse(localStorage.getItem(keyOf(key)) ?? "null");
      } catch {
        return null;
      }
    },
  };
}

function tell(event: QueueEvent) {
  const { transfer } = event;
  const place = event.device?.name ?? "";
  if (event.type === "delivered") {
    toast.success(translate("library:devices.queue.delivered", { title: transfer.title, place }), { id: toastOf(transfer.to_device) });
    if (event.kept) toast(translate("library:transfer.keptHere", { count: 1 }));
  } else if (event.type === "arrived") {
    for (const listener of arrivals) listener(event);
    toast.success(translate(event.duplicate ? "library:devices.queue.alreadyHere" : "library:devices.queue.arrived", { title: transfer.title, place }));
  } else toast.error(translate("library:devices.queue.refused", { title: transfer.title, place }));
}

type Arrival = Extract<QueueEvent, { type: "arrived" }>;
const arrivals = new Set<(event: Arrival) => void>();
/** Calls for each book that came from another device. */
export function onBookArrived(listener: (event: Arrival) => void) {
  arrivals.add(listener);
  return () => { arrivals.delete(listener); };
}

const SHARES_KEY = "lyceum:device-shares-shelf";
/** Whether the other devices of the account see the titles of this library. */
export const sharesShelf = () => localStorage.getItem(SHARES_KEY) !== "no";
export function setSharesShelf(shares: boolean) {
  localStorage.setItem(SHARES_KEY, shares ? "yes" : "no");
  void accountDevices.look();
}

/** One notice for each device: the newer takes the place of the older. */
export const toastOf = (deviceId: string) => `device:${deviceId.replace(PREFIX, "")}`;

let leaving: Promise<boolean> | null = null;

/** Takes this computer from the list of the account; false when that has to wait. */
function leaveList(userId: string): Promise<boolean> {
  leaving ??= (async () => {
    if (listedIn() !== userId) return true;
    try {
      await createSupabasePort(userId).forget(ownId());
      setListedIn(null);
      return true;
    } catch {
      return false;
    }
  })().finally(() => { leaving = null; });
  return leaving;
}

/** Puts this computer among the devices of the account, for as long as someone is signed in and wants it there. */
export function useAccountDeviceQueue(userId: string | null | undefined, wanted: boolean) {
  // What could not be said without a connection is said when there is one.
  useEffect(() => {
    if (userId === undefined) return undefined;
    const settle = () => {
      void sayGoodbye(userId);
      if (userId && !wanted) void leaveList(userId);
      // The titles of the others do not stay behind.
      if (!userId || !wanted) void window.api?.deviceSyncFollowShelves?.([]);
    };
    settle();
    window.addEventListener("online", settle);
    window.addEventListener("focus", settle);
    return () => {
      window.removeEventListener("online", settle);
      window.removeEventListener("focus", settle);
    };
  }, [userId, wanted]);

  useEffect(() => {
    if (!userId || !wanted || typeof window.api?.getThisDevice !== "function") return undefined;
    let stopped = false;
    let timer = 0;
    let mine: DeviceQueue | null = null;
    const look = async () => {
      window.clearTimeout(timer);
      // Without a connection there is nothing to say: the next look tries again.
      await mine?.look().catch(() => undefined);
      window.clearTimeout(timer);
      if (!stopped) timer = window.setTimeout(() => void look(), { moving: NOW_MS, near: SOON_MS, idle: LATER_MS }[mine?.pace() ?? "idle"]);
    };
    const onFocus = () => void look();
    void (async () => {
      const host = await thisComputer(userId);
      // Entering before the last leaving is done would take this computer out again.
      await leaving;
      await sayGoodbye(userId);
      if (stopped) return;
      setListedIn(userId);
      mine = queue = createDeviceQueue(createSupabasePort(userId), host, tell);
      mine.subscribe(announce);
      announce();
      void look();
      window.addEventListener("focus", onFocus);
    })();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      window.removeEventListener("focus", onFocus);
      if (queue === mine) queue = null;
      announce();
    };
  }, [userId, wanted]);
}

/** Before signing out: a device out of the account is not in its list. */
export async function leaveAccountDevices(userId: string | null | undefined) {
  if (!userId || listedIn() !== userId) return;
  const late = new Promise<boolean>((resolve) => { setTimeout(() => resolve(false), 3000); });
  if (await Promise.race([leaveList(userId), late])) return;
  await Promise.race([prepareGoodbye(userId, ownId()).catch(() => undefined), late]);
  setListedIn(null);
}

const uuidOf = (id: string) => id.slice(PREFIX.length);
export const isAccountDevice = (id: string) => id.startsWith(PREFIX);

/** Still on the way between this computer and a device. */
const isBetween = (deviceId: string) => (row: DeviceTransfer) => row.state !== "received"
  && (row.to_device === deviceId || (row.from_device === deviceId && row.to_device === ownId()));

function toLibraryDevice(device: AccountDevice, transfers: QueueSnapshot["transfers"]): LibraryDevice {
  const id = PREFIX + device.id;
  return {
    id, sendId: id, name: device.name, kind: device.kind, link: "account", accepts: device.accepts,
    connected: device.connected, lastSeen: Date.parse(device.last_seen), bookCount: device.shelf_tag ? device.shelf_count ?? null : null, storage: null,
    waiting: transfers.filter(isBetween(device.id)).length,
  };
}

export function useAccountDevices() {
  const { devices, transfers, sources } = useQueueSnapshot();
  return {
    devices: devices.map((device) => toLibraryDevice(device, transfers)),
    /** The books waiting for a device, and the ones coming from it. */
    queueOf: (id: string) => transfers.filter(isBetween(uuidOf(id))),
    sources,
  };
}

/** What can be done with the devices of the account, by the id the library gives them. */
export const accountDevices = {
  look: () => queue?.look().catch(() => undefined),
  cancel: async (transferId: string) => queue?.cancel(transferId),
  retry: async (transferId: string) => queue?.retry(transferId),
  rename: async (id: string, name: string) => queue?.rename(uuidOf(id), name),
  forget: async (id: string) => queue?.forget(uuidOf(id)),
  async send(id: string, book: { fileHash: string; title: string }, action: "copy" | "move") {
    const device = queue?.getSnapshot().devices.find((item) => item.id === uuidOf(id));
    if (!queue || !device) throw new QueueError("offline");
    await queue.send(device, book, action);
  },
  /** Asks for a book of the list of a device. */
  async ask(book: { fileHash: string; fileName: string | null; title: string; fileSize: number }, action: "copy" | "move", place: BookPlace) {
    const asked = parseAccountBook(book.fileHash);
    const device = queue?.getSnapshot().devices.find((item) => item.id === asked?.deviceId);
    if (!queue || !asked || !device) throw new QueueError("offline");
    await queue.ask(device, { key: asked.key, name: book.fileName || book.title, title: book.title, size: book.fileSize }, action, place);
  },
};
