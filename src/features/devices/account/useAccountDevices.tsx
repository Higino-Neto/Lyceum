import { useEffect, useSyncExternalStore } from "react";
import toast from "react-hot-toast";
import { translate } from "../../../i18n";
import type { LibraryDevice } from "../../../types/DeviceTypes";
import { listedIn, prepareGoodbye, sayGoodbye, setListedIn } from "./farewell";
import { createDeviceQueue, type DeviceQueue, type QueueSnapshot } from "./deviceQueue";
import { COMPUTER_ACCEPTS, QueueError, type AccountDevice, type QueueEvent, type QueueHost } from "./model";
import { createSupabasePort } from "./supabasePort";

/** Someone is there to answer. */
const SOON_MS = 15_000;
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
  const { name, platform, version } = await window.api.getThisDevice();
  const keyOf = (key: string) => `lyceum:device-queue:${userId}:${key}`;
  return {
    own: { id: ownId(), name, kind: "computer", platform, version, accepts: COMPUTER_ACCEPTS },
    async read(fileHash) {
      const result = await window.api.deviceSyncReadBook(fileHash);
      if ("error" in result) throw new QueueError(result.error === "FILE_TOO_LARGE" ? "too-large" : "file-not-found");
      return result;
    },
    async save(fileName, bytes) {
      const result = await window.api.deviceSyncSaveBook(fileName, bytes);
      if ("error" in result) throw new Error(result.error);
      return result;
    },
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
    toast.success(translate(event.duplicate ? "library:devices.queue.alreadyHere" : "library:devices.queue.arrived", { title: transfer.title, place }));
  } else toast.error(translate("library:devices.queue.refused", { title: transfer.title, place }));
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
      if (!stopped) timer = window.setTimeout(() => void look(), mine?.busy() ? SOON_MS : LATER_MS);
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

function toLibraryDevice(device: AccountDevice, transfers: QueueSnapshot["transfers"]): LibraryDevice {
  const id = PREFIX + device.id;
  return {
    id, sendId: id, name: device.name, kind: device.kind, link: "account", accepts: device.accepts,
    connected: device.connected, lastSeen: Date.parse(device.last_seen), bookCount: null, storage: null,
    waiting: transfers.filter((row) => row.to_device === device.id && row.state !== "received").length,
  };
}

export function useAccountDevices() {
  const { devices, transfers, sources } = useQueueSnapshot();
  return {
    devices: devices.map((device) => toLibraryDevice(device, transfers)),
    /** The books waiting for a device. */
    queueOf: (id: string) => transfers.filter((row) => row.to_device === uuidOf(id) && row.state !== "received"),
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
};
