/**
 * Tells one e-reader from another, wherever it is mounted. The folder of a
 * device changes between plugs ("Kindle", "Kindle1", another drive letter), so
 * it is only the last resort.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ReaderKind } from "../../src/types/DeviceTypes";

interface Places {
  mountInfo: string;
  sysBlock: string;
  uuids: string;
}

const LINUX: Places = { mountInfo: "/proc/self/mountinfo", sysBlock: "/sys/dev/block", uuids: "/dev/disk/by-uuid" };

function readText(filePath: string): string {
  try {
    return fs.readFileSync(filePath, "utf8").trim();
  } catch {
    return "";
  }
}

/** The kernel writes a space in a path as "\040". */
const unescapeMount = (value: string) => value.replace(/\\([0-7]{3})/g, (_, code: string) => String.fromCharCode(parseInt(code, 8)));

/** The serial number of the USB device a folder is mounted from, or else the id of its volume. */
export function linuxVolumeKey(rootPath: string, places: Places = LINUX): string | null {
  const mount = readText(places.mountInfo).split("\n").map((line) => line.split(" ")).filter((fields) => unescapeMount(fields[4] ?? "") === rootPath).at(-1);
  if (!mount) return null;
  try {
    for (let folder = fs.realpathSync(path.join(places.sysBlock, mount[2]!)); folder !== path.dirname(folder); folder = path.dirname(folder)) {
      const vendor = readText(path.join(folder, "idVendor"));
      if (!vendor) continue;
      const serial = readText(path.join(folder, "serial"));
      if (serial) return `usb:${vendor}:${readText(path.join(folder, "idProduct"))}:${serial}`;
      break;
    }
  } catch {
    /* Not a block device: the volume may still have an id. */
  }
  const source = mount[mount.indexOf("-") + 2];
  try {
    const uuid = fs.readdirSync(places.uuids).find((name) => fs.realpathSync(path.join(places.uuids, name)) === source);
    return uuid ? `volume:${uuid}` : null;
  } catch {
    return null;
  }
}

function windowsVolumeKey(rootPath: string): string | null {
  try {
    // On Windows this is the serial number of the volume, and not a drive letter.
    const { dev } = fs.statSync(rootPath, { bigint: true });
    return dev ? `volume:${dev.toString(16)}` : null;
  } catch {
    return null;
  }
}

function keyOf(rootPath: string, kind: ReaderKind): string {
  if (process.env.LYCEUM_VOLUMES) {
    const simulated = readText(path.join(rootPath, ".lyceum-device"));
    if (simulated) return `simulated:${simulated}`;
  }
  // Kobo writes its serial number first in this file.
  const kobo = kind === "kobo" ? readText(path.join(rootPath, ".kobo", "version")).split(",")[0] : "";
  if (kobo) return `kobo:${kobo}`;
  // The name of an MTP mount is made of the maker, the model and the serial number.
  const mtp = /[\\/]gvfs[\\/](mtp:host=[^\\/]+)/.exec(rootPath)?.[1];
  if (mtp) return mtp;
  const volume = process.platform === "linux" ? linuxVolumeKey(rootPath) : process.platform === "win32" ? windowsVolumeKey(rootPath) : null;
  return volume ?? `path:${path.resolve(rootPath)}`;
}

/** Only a digest leaves here: a serial number identifies its owner. */
export const deviceIdFrom = (key: string) => crypto.createHash("sha1").update(key).digest("hex");

export const identifyDevice = (rootPath: string, kind: ReaderKind) => deviceIdFrom(keyOf(rootPath, kind));
