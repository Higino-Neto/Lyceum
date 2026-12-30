import { pathToFileURL } from "node:url";

export interface LinuxFileClipboardPayload {
  format: "text/uri-list" | "x-special/gnome-copied-files";
  data: Buffer;
}

export function buildLinuxFileClipboardPayload(
  filePaths: string[],
  desktop = process.env.XDG_CURRENT_DESKTOP || process.env.DESKTOP_SESSION || "",
): LinuxFileClipboardPayload {
  const paths = [...new Set(filePaths)].filter(Boolean);
  if (paths.length === 0) throw new Error("Nenhum arquivo encontrado");

  const uriList = paths.map((filePath) => pathToFileURL(filePath).href).join("\r\n");
  const usesGnomeClipboard = /gnome|unity|cinnamon|mate|budgie/i.test(desktop);
  return usesGnomeClipboard
    ? {
        format: "x-special/gnome-copied-files",
        data: Buffer.from(`copy\n${uriList}\r\n`, "utf8"),
      }
    : {
        format: "text/uri-list",
        data: Buffer.from(`${uriList}\r\n`, "utf8"),
      };
}

/** The two clipboard APIs Lyceum runs on: Electron 44+ and the Legacy build (Electron 22). */
export interface FileClipboardTarget {
  write?: (items: never[]) => unknown;
  writeBuffer?: (format: string, buffer: Buffer) => void;
}

type ClipboardItemConstructor = new (items: Record<string, string | Blob>) => unknown;

/**
 * Electron 44 replaced clipboard.writeBuffer with clipboard.write(ClipboardItem[]),
 * where raw OS formats use the `electron application/osclipboard` key. The
 * Windows Legacy build still runs Electron 22, so both paths are kept.
 */
export async function writeLinuxFileClipboard(
  clipboard: FileClipboardTarget,
  payload: LinuxFileClipboardPayload,
  ClipboardItemClass?: ClipboardItemConstructor,
): Promise<void> {
  if (typeof clipboard.writeBuffer === "function") {
    clipboard.writeBuffer(payload.format, payload.data);
    return;
  }
  if (typeof clipboard.write !== "function" || !ClipboardItemClass) {
    throw new Error("This Electron version has no clipboard API for files");
  }
  const item = new ClipboardItemClass({
    [`electron application/osclipboard;format="${payload.format}"`]: new Blob([new Uint8Array(payload.data)]),
  });
  await clipboard.write([item as never]);
}
