/**
 * The e-readers that were plugged in once: their names, and the books they had.
 * Kept in files of their own, and not in the database, so that a change here
 * never keeps an older Lyceum from opening the library.
 */
import fs from "node:fs";
import path from "node:path";
import electron from "electron";
import type { DeviceKind } from "../../src/types/DeviceTypes";
import type { DocumentRecord } from "../../src/types/LibraryTypes";
import { say } from "../main-text";

const { app } = electron;
const MAX_NAME = 60;

export interface KnownDevice {
  id: string;
  name: string;
  kind: DeviceKind;
  lastSeen: number;
  bookCount: number | null;
}

let known: Map<string, KnownDevice> | null = null;
/** Forgotten while plugged in: out of the list until it is plugged in again. */
const forgotten = new Set<string>();
/** The devices plugged in now, by how they were found. */
const pluggedBy = new Map<string, "disk" | "mtp">();

const listFile = () => path.join(app.getPath("userData"), "known-devices.json");
const booksFile = (id: string) => path.join(app.getPath("userData"), "device-books", `${id}.json`);
const isId = (id: string) => /^[a-f0-9]{40}$/.test(id);

function write(filePath: string, value: unknown) {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const partial = `${filePath}.tmp`;
    fs.writeFileSync(partial, JSON.stringify(value));
    fs.renameSync(partial, filePath);
  } catch (error) {
    console.warn(`[devices] ${path.basename(filePath)}:`, error);
  }
}

function read<T>(filePath: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
  } catch {
    return null;
  }
}

function all(): Map<string, KnownDevice> {
  if (known) return known;
  const saved = read<{ devices?: KnownDevice[] }>(listFile())?.devices;
  known = new Map((Array.isArray(saved) ? saved : []).filter((device) => device && isId(device.id) && typeof device.name === "string").map((device) => [device.id, device]));
  return known;
}

const save = () => write(listFile(), { version: 1, devices: [...all().values()] });

/** "Kindle", and "Kindle 2" for the next one. */
function freeName(wanted: string): string {
  const taken = new Set([...all().values()].map((device) => device.name.toLowerCase()));
  let name = wanted;
  for (let number = 2; taken.has(name.toLowerCase()); number += 1) name = `${wanted} ${number}`;
  return name;
}

const usualName = (kind: DeviceKind) => (kind === "kindle" ? "Kindle" : kind === "kobo" ? "Kobo" : say("E-reader", "Leitor"));

/** The device as it is remembered, from its first plug on. */
export function rememberDevice(id: string, kind: DeviceKind, ownName?: string): KnownDevice {
  const before = all().get(id);
  if (before) return before;
  const device: KnownDevice = { id, kind, name: freeName(ownName?.trim().slice(0, MAX_NAME) || usualName(kind)), lastSeen: Date.now(), bookCount: null };
  all().set(id, device);
  save();
  return device;
}

export const knownDevices = (): KnownDevice[] => [...all().values()];

export function markSeen(ids: Iterable<string>) {
  let changed = false;
  for (const id of ids) {
    const device = all().get(id);
    if (!device) continue;
    device.lastSeen = Date.now();
    changed = true;
  }
  if (changed) save();
}

export function renameDevice(id: string, name: string): boolean {
  const device = all().get(id);
  const next = name.trim().slice(0, MAX_NAME);
  if (!device || !next) return false;
  device.name = next;
  save();
  return true;
}

/** Only what is remembered goes away; the books of the device stay on it. */
export function forgetDevice(id: string): boolean {
  if (!isId(id) || !all().delete(id)) return false;
  if (pluggedBy.has(id)) forgotten.add(id);
  save();
  fs.rmSync(booksFile(id), { force: true });
  return true;
}

export const isForgotten = (id: string) => forgotten.has(id);

/**
 * Leaves out the forgotten ones, until they are unplugged. Each way of looking
 * only knows of its own devices: one that it does not find may be in the other.
 */
export function withoutForgotten<T extends { id: string }>(plugged: T[], way: "disk" | "mtp"): T[] {
  const ids = new Set(plugged.map((device) => device.id));
  for (const [id, from] of pluggedBy) {
    if (from !== way || ids.has(id)) continue;
    pluggedBy.delete(id);
    forgotten.delete(id);
  }
  for (const id of ids) pluggedBy.set(id, way);
  return plugged.filter((device) => !forgotten.has(device.id));
}

export function keepBooks(id: string, books: DocumentRecord[]) {
  const device = all().get(id);
  if (!device) return;
  device.bookCount = books.length;
  device.lastSeen = Date.now();
  save();
  write(booksFile(id), books);
}

/** The books a device had when it was last plugged in. */
export function lastBooks(id: string): DocumentRecord[] {
  if (!isId(id)) return [];
  const books = read<DocumentRecord[]>(booksFile(id));
  return Array.isArray(books) ? books : [];
}
