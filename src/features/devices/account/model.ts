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
}

export type TransferState = "uploading" | "ready" | "received" | "failed";

export interface DeviceTransfer {
  id: string;
  from_device: string;
  to_device: string;
  action: "copy" | "move";
  title: string;
  file_name: string;
  size: number;
  sha256: string;
  state: TransferState;
  error: string | null;
  created_at: string;
}

/** The free plan of the server takes files of up to 50 MB. */
export const MAX_ACCOUNT_FILE = 50 * 1024 * 1024;
/** Formats the library of a computer takes from another device. */
export const COMPUTER_ACCEPTS = ["pdf", "epub", "cbz", "mobi", "azw", "azw3", "kfx"];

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
  create(row: Omit<DeviceTransfer, "state" | "error" | "created_at">): Promise<void>;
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
  save(fileName: string, bytes: Uint8Array): Promise<{ duplicate: boolean }>;
  trash(fileHash: string): Promise<boolean>;
  remember(key: "sources" | "devices", value: unknown): void;
  recall<T>(key: "sources" | "devices"): T | null;
}

export type QueueEvent =
  | { type: "delivered"; transfer: DeviceTransfer; device: AccountDevice | undefined; /** Moved, but still here. */ kept: boolean }
  | { type: "arrived"; transfer: DeviceTransfer; device: AccountDevice | undefined; duplicate: boolean }
  | { type: "refused"; transfer: DeviceTransfer; device: AccountDevice | undefined };
