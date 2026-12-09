/**
 * HTML -> PDF with a system Chrome/Chromium/Edge driven over the DevTools
 * protocol. The browser is started with `--remote-debugging-pipe`, so the
 * protocol runs over two inherited file descriptors (3: commands, 4: replies,
 * NUL-separated JSON): no port, no WebSocket client, no extra dependency.
 */
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Readable, Writable } from "node:stream";
import { pathToFileURL } from "node:url";
import {
  WAIT_FOR_PAGE_ASSETS_SCRIPT,
  abortError,
  resolvePaperSize,
  throwIfAborted,
  type EnvironmentVariables,
  type HtmlToPdfJob,
  type HtmlToPdfRenderer,
  type PdfPrintSettings,
} from "./ports";

export interface CdpRendererOptions {
  /** Chrome, Chromium, Edge or Brave executable. */
  binary: string;
  /** Block network requests from the page (default true). */
  offline?: boolean;
  /** Per-job timeout (default 10 minutes). */
  timeoutMs?: number;
  extraArgs?: string[];
  env?: EnvironmentVariables;
}

/** Arguments for a throwaway headless browser profile. */
export function chromiumHeadlessArgs(profileDir: string, extraArgs: string[] = []): string[] {
  return [
    "--headless=new",
    "--remote-debugging-pipe",
    `--user-data-dir=${profileDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-gpu",
    "--disable-extensions",
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-sync",
    "--disable-default-apps",
    "--mute-audio",
    "--hide-scrollbars",
    ...extraArgs,
    "about:blank",
  ];
}

/** Maps the renderer-independent settings to `Page.printToPDF` parameters. */
export function toCdpPrintParams(settings: PdfPrintSettings): Record<string, unknown> {
  const paper = resolvePaperSize(settings.pageSize);
  const params: Record<string, unknown> = {
    landscape: settings.landscape ?? false,
    printBackground: settings.printBackground ?? true,
    preferCSSPageSize: settings.preferCSSPageSize ?? true,
    displayHeaderFooter: settings.displayHeaderFooter ?? false,
    paperWidth: paper.width,
    paperHeight: paper.height,
    generateTaggedPDF: settings.generateTaggedPDF ?? true,
    generateDocumentOutline: settings.generateDocumentOutline ?? true,
    transferMode: "ReturnAsStream",
  };
  if (settings.headerTemplate !== undefined) params.headerTemplate = settings.headerTemplate;
  if (settings.footerTemplate !== undefined) params.footerTemplate = settings.footerTemplate;
  if (settings.margins) {
    params.marginTop = settings.margins.top;
    params.marginBottom = settings.margins.bottom;
    params.marginLeft = settings.margins.left;
    params.marginRight = settings.margins.right;
  }
  return params;
}

interface CdpMessage {
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { message: string; code?: number };
  sessionId?: string;
}

/** Minimal DevTools protocol client over the pipe transport. */
export class CdpPipeConnection {
  private nextId = 1;
  private buffer = "";
  private readonly pending = new Map<number, { resolve: (value: Record<string, unknown>) => void; reject: (error: Error) => void }>();
  private readonly listeners = new Set<(message: CdpMessage) => void>();
  private closedError: Error | null = null;

  constructor(private readonly input: Writable, output: Readable) {
    output.setEncoding("utf8");
    output.on("data", (chunk: string) => this.onData(chunk));
    output.on("close", () => this.failAll(new Error("The browser closed the DevTools connection.")));
    input.on("error", (error) => this.failAll(error));
  }

  private onData(chunk: string) {
    this.buffer += chunk;
    let end = this.buffer.indexOf("\0");
    while (end >= 0) {
      const raw = this.buffer.slice(0, end);
      this.buffer = this.buffer.slice(end + 1);
      end = this.buffer.indexOf("\0");
      let message: CdpMessage;
      try {
        message = JSON.parse(raw) as CdpMessage;
      } catch {
        continue;
      }
      if (message.id !== undefined) {
        const waiter = this.pending.get(message.id);
        if (!waiter) continue;
        this.pending.delete(message.id);
        if (message.error) waiter.reject(new Error(`DevTools: ${message.error.message}`));
        else waiter.resolve(message.result ?? {});
      } else {
        for (const listener of this.listeners) listener(message);
      }
    }
  }

  failAll(error: Error) {
    if (this.closedError) return;
    this.closedError = error;
    for (const waiter of this.pending.values()) waiter.reject(error);
    this.pending.clear();
  }

  send(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<Record<string, unknown>> {
    if (this.closedError) return Promise.reject(this.closedError);
    const id = this.nextId++;
    const message = JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params });
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.input.write(`${message}\0`);
    });
  }

  waitFor(method: string, sessionId: string | undefined, timeoutMs: number): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.listeners.delete(listener);
        reject(new Error(`DevTools: timed out waiting for ${method}.`));
      }, timeoutMs);
      const listener = (message: CdpMessage) => {
        if (message.method !== method || (sessionId && message.sessionId !== sessionId)) return;
        clearTimeout(timer);
        this.listeners.delete(listener);
        resolve(message.params ?? {});
      };
      this.listeners.add(listener);
    });
  }
}

export class CdpChromiumRenderer implements HtmlToPdfRenderer {
  readonly kind = "chromium-cdp" as const;
  description: string;
  private browser: { child: ChildProcess; connection: CdpPipeConnection; profile: string } | null = null;

  constructor(private readonly options: CdpRendererOptions) {
    this.description = `Chromium at ${options.binary}`;
  }

  private async launch() {
    if (this.browser) return this.browser;
    const profile = await fs.promises.mkdtemp(path.join(os.tmpdir(), "lyceum-chromium-"));
    const child = spawn(this.options.binary, chromiumHeadlessArgs(profile, this.options.extraArgs), {
      env: (this.options.env ?? process.env) as NodeJS.ProcessEnv,
      stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    const stderr: string[] = [];
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      if (stderr.length < 200) stderr.push(chunk);
    });
    const commandPipe = child.stdio[3] as Writable | null;
    const replyPipe = child.stdio[4] as Readable | null;
    if (!commandPipe || !replyPipe) throw new Error("Could not open the browser DevTools pipe.");
    const connection = new CdpPipeConnection(commandPipe, replyPipe);
    const spawnFailure = new Promise<never>((_, reject) => {
      child.once("error", (error) => reject(new Error(`Could not start ${this.options.binary}: ${error.message}`)));
      child.once("exit", (code) => {
        const error = new Error(`The browser exited (code ${code ?? "?"}): ${stderr.join("").trim().split(/\r?\n/).slice(-3).join(" | ")}`);
        connection.failAll(error);
        reject(error);
      });
    });
    spawnFailure.catch(() => undefined);
    const version = await Promise.race([connection.send("Browser.getVersion"), spawnFailure]);
    if (typeof version.product === "string") this.description = `${version.product} at ${this.options.binary}`;
    this.browser = { child, connection, profile };
    return this.browser;
  }

  async printHtml(job: HtmlToPdfJob): Promise<Uint8Array[]> {
    throwIfAborted(job.signal);
    const { connection } = await this.launch();
    const timeoutMs = this.options.timeoutMs ?? 10 * 60 * 1000;
    const { targetId } = await connection.send("Target.createTarget", { url: "about:blank" }) as { targetId: string };
    const { sessionId } = await connection.send("Target.attachToTarget", { targetId, flatten: true }) as { sessionId: string };
    const onAbort = () => void connection.send("Target.closeTarget", { targetId }).catch(() => undefined);
    job.signal?.addEventListener("abort", onAbort, { once: true });
    const deadline = setTimeout(onAbort, timeoutMs);
    try {
      await connection.send("Page.enable", {}, sessionId);
      if (this.options.offline !== false) {
        await connection.send("Network.enable", {}, sessionId);
        await connection.send("Network.setBlockedURLs", { urls: ["http://*", "https://*", "ws://*", "wss://*", "ftp://*"] }, sessionId);
      }
      const loaded = connection.waitFor("Page.loadEventFired", sessionId, timeoutMs);
      const navigation = await connection.send("Page.navigate", { url: pathToFileURL(path.resolve(job.htmlPath)).href }, sessionId);
      if (typeof navigation.errorText === "string" && navigation.errorText) {
        throw new Error(`The browser could not open the HTML: ${navigation.errorText}`);
      }
      await loaded;
      throwIfAborted(job.signal);
      await connection.send("Runtime.evaluate", { expression: WAIT_FOR_PAGE_ASSETS_SCRIPT, awaitPromise: true, returnByValue: true }, sessionId);
      const results: Uint8Array[] = [];
      for (const settings of job.prints) {
        throwIfAborted(job.signal);
        const printed = await connection.send("Page.printToPDF", toCdpPrintParams(settings), sessionId) as { stream?: string; data?: string };
        results.push(printed.stream
          ? await readStream(connection, printed.stream, sessionId)
          : new Uint8Array(Buffer.from(printed.data ?? "", "base64")));
      }
      return results;
    } catch (error) {
      if (job.signal?.aborted) throw abortError();
      throw error;
    } finally {
      clearTimeout(deadline);
      job.signal?.removeEventListener("abort", onAbort);
      await connection.send("Target.closeTarget", { targetId }).catch(() => undefined);
    }
  }

  async dispose(): Promise<void> {
    const browser = this.browser;
    this.browser = null;
    if (!browser) return;
    await browser.connection.send("Browser.close").catch(() => undefined);
    await new Promise<void>((resolve) => {
      if (browser.child.exitCode !== null) return resolve();
      const timer = setTimeout(() => {
        browser.child.kill("SIGKILL");
        resolve();
      }, 3000);
      browser.child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
    await fs.promises.rm(browser.profile, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function readStream(connection: CdpPipeConnection, handle: string, sessionId: string): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  for (;;) {
    const chunk = await connection.send("IO.read", { handle, size: 1 << 20 }, sessionId) as { data: string; eof: boolean; base64Encoded?: boolean };
    chunks.push(Buffer.from(chunk.data, chunk.base64Encoded ? "base64" : "binary"));
    if (chunk.eof) break;
  }
  await connection.send("IO.close", { handle }, sessionId).catch(() => undefined);
  return new Uint8Array(Buffer.concat(chunks));
}
