import type { IpcMain, WebContents } from "electron";

export interface WebLiveHandlerDependencies {
  /** Runs a bridge command in the live page `guestId` embedded by `sender`. */
  runCommand(sender: WebContents, guestId: unknown, command: unknown): Promise<boolean>;
}

/** Commands from a reader window to the live page it embeds (restore position, clear selection). */
export function registerWebLiveHandlers(ipcMain: IpcMain, dependencies: WebLiveHandlerDependencies): void {
  ipcMain.handle("web-live:command", (event, guestId: unknown, command: unknown) => dependencies.runCommand(event.sender, guestId, command));
}
