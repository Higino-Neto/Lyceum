import type { IpcMain, WebContents } from "electron";
import type { CatalogRepository } from "../infrastructure/sqlite-catalog-repository";
import { nonEmptyString } from "../ipc/validation";
import { isWritableDeviceBook, type DeviceBooks } from "../services/device-books";
import type { MetadataChange, MetadataService } from "../services/metadata-service";
import type { MetadataPreferencesInput, MetadataSettingsStore } from "../services/metadata-settings";

export interface CatalogHandlerDependencies {
  catalog: CatalogRepository;
  metadata: MetadataService;
  deviceBooks: DeviceBooks;
  settings: MetadataSettingsStore;
  /** The books on screen, by window and reader ("3:main"). */
  openBooks: Map<string, Set<string>>;
  onChanged(): void;
  showBackups(): void;
}

const BATCH_LIMIT = 5000;
/** A reader that changes tabs says "none" for a moment. */
const CLOSED_AFTER_MS = 3000;
const texts = (value: unknown, limit = BATCH_LIMIT) =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.trim() !== "").slice(0, limit) : [];

export function registerCatalogHandlers(ipcMain: IpcMain, dependencies: CatalogHandlerDependencies) {
  const { catalog, metadata, deviceBooks, settings, openBooks, onChanged } = dependencies;
  const changed = <T>(result: T): T => { onChanged(); return result; };
  const save = async (changes: MetadataChange[], sender: WebContents) => {
    const tell = (done: number, total: number) => {
      if (total > 1 && !sender.isDestroyed()) sender.send("metadata:progress", { done, total });
    };
    // The library and a device are never on screen together.
    if (changes.some(({ fileHash }) => isWritableDeviceBook(fileHash))) return deviceBooks.save(changes, tell);
    return changed(await metadata.save(changes, false, tell));
  };

  ipcMain.handle("metadata:save-many", (event, raw: unknown) => {
    const changes = (Array.isArray(raw) ? raw.slice(0, BATCH_LIMIT) : []).filter((change): change is MetadataChange =>
      Boolean(change) && typeof change.fileHash === "string" && Boolean(change.patch) && typeof change.patch === "object");
    return save(changes.map(({ fileHash, patch, scope, attach }) => ({
      fileHash, patch, scope: scope === "book" || scope === "file" ? scope : undefined, attach: Array.isArray(attach) ? attach : [],
    })), event.sender);
  });
  ipcMain.handle("metadata:undo", async (_, batchId: unknown) => {
    const id = nonEmptyString(batchId, "batchId", 100);
    return await deviceBooks.undo(id) ?? changed(await metadata.undo(id));
  });
  ipcMain.handle("metadata:settings", () => settings.preferences());
  ipcMain.handle("metadata:save-settings", (_, input: unknown) =>
    settings.save((input && typeof input === "object" ? input : {}) as MetadataPreferencesInput));
  ipcMain.handle("metadata:show-backups", () => dependencies.showBackups());

  let closing: ReturnType<typeof setTimeout> | undefined;
  const flushSoon = () => {
    clearTimeout(closing);
    closing = setTimeout(() => void metadata.flush().then((written) => { if (written > 0) onChanged(); }), CLOSED_AFTER_MS);
  };
  const watched = new Set<number>();
  ipcMain.on("metadata:open-books", (event, reader: unknown, hashes: unknown) => {
    const { sender } = event;
    openBooks.set(`${sender.id}:${String(reader).slice(0, 20)}`, new Set(texts(hashes, 50)));
    if (!watched.has(sender.id)) {
      watched.add(sender.id);
      const { id: senderId } = sender;
      sender.once("destroyed", () => {
        watched.delete(senderId);
        for (const key of openBooks.keys()) if (key.startsWith(`${senderId}:`)) openBooks.delete(key);
        flushSoon();
      });
    }
    flushSoon();
  });

  ipcMain.handle("catalog:facets", () => catalog.facetCounts());

  ipcMain.handle("catalog:author-spellings", () => catalog.authorSpellings());
  ipcMain.handle("catalog:merge-authors", (event, from: unknown, to: unknown) => save(
    catalog.authorRenames(texts(from, 200), nonEmptyString(to, "name", 300))
      .map(({ fileHash, author }) => ({ fileHash, patch: { author } })), event.sender));
  ipcMain.handle("catalog:rename-tag", (event, from: unknown, to: unknown) => save(
    catalog.tagRenames(nonEmptyString(from, "tag", 300), to === null ? null : nonEmptyString(to, "tag", 300))
      .map(({ fileHash, subject }) => ({ fileHash, patch: { subject } })), event.sender));
  ipcMain.handle("catalog:untidy", (_, limit: unknown, offset: unknown) =>
    catalog.untidy(Math.min(200, Math.max(1, Number(limit) || 50)), Math.max(0, Number(offset) || 0)));
}
