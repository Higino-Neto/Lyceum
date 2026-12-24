/**
 * Shows a file in the file manager. On Linux, Electron asks over D-Bus, and
 * waits some 25 s for an answer when the service that should give it belongs to
 * a desktop that is not running; the file manager is started directly instead.
 */
import { execFile, spawn } from "node:child_process";
import path from "node:path";
import electron from "electron";

/** Those that open a folder with a file of it selected, by desktop entry. */
const FILE_MANAGERS: Record<string, (filePath: string) => [string, string[]]> = {
  "org.gnome.Nautilus.desktop": (file) => ["nautilus", ["--select", file]],
  "org.kde.dolphin.desktop": (file) => ["dolphin", ["--select", file]],
  "nemo.desktop": (file) => ["nemo", [file]],
  "caja-folder-handler.desktop": (file) => ["caja", ["--select", file]],
};

export function fileManagerCommand(desktopEntry: string, filePath: string): [string, string[]] | null {
  return FILE_MANAGERS[desktopEntry.trim()]?.(filePath) ?? null;
}

function defaultFileManager(): Promise<string> {
  return new Promise((resolve) => {
    execFile("xdg-mime", ["query", "default", "inode/directory"], { timeout: 1500 }, (error, output) => resolve(error ? "" : output));
  });
}

export async function showInFolder(filePath: string): Promise<void> {
  // Inside a sandbox only the desktop's portal reaches the file manager.
  if (process.platform !== "linux" || process.env.FLATPAK_ID || process.env.SNAP) {
    electron.shell.showItemInFolder(filePath);
    return;
  }
  const openFolder = () => void electron.shell.openPath(path.dirname(filePath));
  const command = fileManagerCommand(await defaultFileManager(), filePath);
  if (!command) {
    openFolder();
    return;
  }
  const child = spawn(command[0], command[1], { detached: true, stdio: "ignore" });
  child.on("error", openFolder);
  child.unref();
}
