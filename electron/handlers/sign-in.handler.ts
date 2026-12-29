import electron, { type IpcMain } from "electron";
import { nonEmptyString, record } from "../ipc/validation";
import { SIGN_IN_PROVIDERS, signInWithBrowser, type SignInProvider } from "../services/browser-sign-in";
import { getMainWindow } from "../app/main-window";

export function registerSignInHandlers(ipcMain: IpcMain): void {
  /** One at a time: asking again gives up on the page left open in the browser. */
  let current: AbortController | null = null;

  ipcMain.handle("auth:browser-sign-in", async (_, raw: unknown) => {
    const input = record(raw, "request");
    const provider = SIGN_IN_PROVIDERS.find((name) => name === input.provider) as SignInProvider | undefined;
    if (!provider) throw new Error("unknown-provider");
    current?.abort();
    const mine = current = new AbortController();
    try {
      const answer = await signInWithBrowser({
        serverUrl: nonEmptyString(input.serverUrl, "serverUrl"),
        provider,
        done: nonEmptyString(input.done, "done"),
        failed: nonEmptyString(input.failed, "failed"),
      }, (url) => electron.shell.openExternal(url), mine.signal);
      const window = getMainWindow();
      if (window?.isMinimized()) window.restore();
      window?.focus();
      return { success: true as const, ...answer };
    } catch (error) {
      return { success: false as const, error: error instanceof Error ? error.message : String(error) };
    } finally {
      if (current === mine) current = null;
    }
  });
  ipcMain.handle("auth:cancel-browser-sign-in", () => { current?.abort(); });
}
