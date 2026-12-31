/** What the library tells the window: something changed, or a message to show. */
import { invalidateFolderStructureCache } from "./library-folders";

export interface FolderChangedPayload {
  event: "add" | "addDir" | "change" | "unlink" | "unlinkDir" | "manual";
  path?: string;
  rootPath?: string;
  changedAt: string;
}

export interface NotificationPayload {
  type: "success" | "error" | "warning";
  message: string;
}

export let emitLibraryChanged: (() => void) | null = null;
let emitNotification: ((notification: NotificationPayload) => void) | null = null;
let emitFolderChanged: ((payload: FolderChangedPayload) => void) | null = null;

export function setLibraryChangeEmitter(callback: (() => void) | null) {
  emitLibraryChanged = callback;
}

export function setNotificationEmitter(callback: ((notification: NotificationPayload) => void) | null) {
  emitNotification = callback;
}

export function setFolderChangeEmitter(callback: ((payload: FolderChangedPayload) => void) | null) {
  emitFolderChanged = callback;
}

let lastNotification: { type: string; message: string } | null = null;

export function sendNotification(type: NotificationPayload["type"], message: string) {
  if (lastNotification?.type === type && lastNotification?.message === message) return;
  lastNotification = { type, message };
  emitNotification?.({ type, message });
  if (type === "error") {
    console.error(`[Notification] ${message}`);
  } else {
    console.warn(`[Notification] ${message}`);
  }
}

export function notifyFolderChanged(payload: Partial<FolderChangedPayload> = {}) {
  invalidateFolderStructureCache(payload.rootPath);
  emitFolderChanged?.({
    event: payload.event ?? "manual",
    path: payload.path,
    rootPath: payload.rootPath,
    changedAt: new Date().toISOString(),
  });
}
