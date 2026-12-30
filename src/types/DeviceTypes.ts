export type ReaderKind = "kindle" | "kobo" | "ereader";
export type DeviceKind = ReaderKind | "phone" | "tablet" | "computer";

/** A device the library knows, plugged in or not. */
export interface LibraryDevice {
  id: string;
  /** How the send service calls it; null when nothing can be sent to it now. */
  sendId: string | null;
  name: string;
  kind: DeviceKind;
  /** By cable, or by the account both are signed in to. */
  link: "usb" | "account";
  connected: boolean;
  /** When it was last seen, in milliseconds. */
  lastSeen: number;
  /** Null until its books were counted once. */
  bookCount: number | null;
  /** In bytes; null when the device does not say, or is not plugged in. */
  storage: { free: number; total: number } | null;
  /** Extensions it opens, when it is the one to say. */
  accepts?: string[];
  /** Books in the queue for it. */
  waiting?: number;
}
