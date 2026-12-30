export type DeviceKind = "kindle" | "kobo" | "ereader";

/** A device the library knows, plugged in or not. */
export interface LibraryDevice {
  id: string;
  /** How the send service calls it; null when nothing can be sent to it now. */
  sendId: string | null;
  name: string;
  kind: DeviceKind;
  connected: boolean;
  /** When it was last plugged in, in milliseconds. */
  lastSeen: number;
  /** Null until its books were counted once. */
  bookCount: number | null;
  /** In bytes; null when the device does not say, or is not plugged in. */
  storage: { free: number; total: number } | null;
}
