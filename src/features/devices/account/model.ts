export type AccountDeviceKind = "phone" | "tablet" | "computer";

/** What this installation says of itself to the account. */
export interface OwnDevice {
  id: string;
  name: string;
  kind: AccountDeviceKind;
  platform: string;
  version: string;
  /** Extensions it opens. */
  accepts: string[];
}

export interface AccountDevice {
  id: string;
  name: string;
  kind: AccountDeviceKind;
  accepts: string[];
  last_seen: string;
  connected: boolean;
  /** What it lets the others see; absent when it shares nothing, or the server is older. */
  shelf_count?: number | null;
  shelf_tag?: string | null;
}

/** A book in the list a device shares. */
export interface ShelfBook {
  /** How the device that has it calls it: the hash of the file here, its path on a phone. */
  key: string;
  name: string;
  title: string;
  author: string;
  format: string;
  size: number;
  pages: number;
  /** In milliseconds. */
  modified: number;
}

/** Books of another device of the account are told apart by their hash, which says where they are. */
export const accountBookHash = (deviceId: string, key: string) => `account:${deviceId}:${key}`;
export const isAccountBook = (fileHash: string) => fileHash.startsWith("account:");
export function parseAccountBook(fileHash: string): { deviceId: string; key: string } | null {
  const [, deviceId, key] = /^account:([^:]+):(.+)$/s.exec(fileHash) ?? [];
  return deviceId && key ? { deviceId, key } : null;
}

/** `asked`: who wants the book waits for the device that has it. */
export type TransferState = "asked" | "uploading" | "ready" | "received" | "failed";

export interface DeviceTransfer {
  id: string;
  from_device: string;
  to_device: string;
  action: "copy" | "move";
  title: string;
  file_name: string;
  size: number;
  /** Null while it is only asked for. */
  sha256: string | null;
  /** The key of the book on the device it was asked of. */
  source: string | null;
  state: TransferState;
  error: string | null;
  created_at: string;
}

/** The free plan of the server takes files of up to 50 MB. */
export const MAX_ACCOUNT_FILE = 50 * 1024 * 1024;

export type QueueErrorCode = "offline" | "queue-full" | "too-large" | "file-not-found" | "server";
export class QueueError extends Error {
  constructor(readonly code: QueueErrorCode, message: string = code) {
    super(message);
  }
}

/** The account, as the queue needs it. */
export interface AccountPort {
  /** Null when this server does not know about devices yet. */
  hello(own: OwnDevice, start: boolean): Promise<{ devices: AccountDevice[]; transfers: DeviceTransfer[] } | null>;
  create(row: Omit<DeviceTransfer, "error" | "created_at">): Promise<void>;
  /** The file asked for is on its way. */
  offer(id: string, file: { file_name: string; size: number; sha256: string }): Promise<void>;
  readShelf(deviceId: string): Promise<{ tag: string; books: ShelfBook[] } | null>;
  /** Null takes the list out of the account. */
  shareShelf(ownId: string, shelf: { tag: string; books: ShelfBook[] } | null): Promise<void>;
  setState(id: string, state: TransferState, error?: string | null): Promise<void>;
  removeRow(id: string): Promise<void>;
  /** A file already there is not an error: the answer of the first try was lost. */
  upload(id: string, bytes: Uint8Array): Promise<void>;
  /** Null when there is no file. */
  download(id: string): Promise<Uint8Array | null>;
  listFiles(): Promise<string[]>;
  removeFiles(ids: string[]): Promise<void>;
  rename(id: string, name: string): Promise<void>;
  forget(id: string): Promise<void>;
}

/** This installation: its files and what it remembers. */
export interface QueueHost {
  own: OwnDevice;
  read(fileHash: string): Promise<{ fileName: string; bytes: Uint8Array }>;
  /** Puts a book in the library; one that is already there is fine. */
  save(fileName: string, bytes: Uint8Array, place: BookPlace | undefined): Promise<{ duplicate: boolean; filePath?: string }>;
  /** Null while this person does not share it; without books when `known` is still right. */
  ownShelf(known: string | null): Promise<{ tag: string; books: ShelfBook[] | null } | null>;
  /** Says which lists there are, and gets the devices whose list is not here. */
  followShelves(devices: Array<{ id: string; tag: string | null }>): Promise<string[]>;
  keepShelf(deviceId: string, shelf: { tag: string; books: ShelfBook[] }): Promise<void>;
  trash(fileHash: string): Promise<boolean>;
  remember(key: QueueMemory, value: unknown): void;
  recall<T>(key: QueueMemory): T | null;
}

export type QueueMemory = "sources" | "devices" | "places";
/** What to do here with a book that was asked for. */
export interface BookPlace { folder: string | null; open?: boolean }

export type QueueEvent =
  | { type: "delivered"; transfer: DeviceTransfer; device: AccountDevice | undefined; /** Moved, but still here. */ kept: boolean }
  | { type: "arrived"; transfer: DeviceTransfer; device: AccountDevice | undefined; duplicate: boolean; place?: BookPlace; filePath?: string }
  | { type: "refused"; transfer: DeviceTransfer; device: AccountDevice | undefined };
