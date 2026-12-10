// Shared helpers for driving the side-by-side "Lyceum Dev" build on a USB
// device: adb wrappers, Chrome DevTools Protocol over the forwarded WebView
// socket, frame statistics and screenshots. No third-party dependencies.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export const PACKAGE = process.env.LYCEUM_DEV_PACKAGE || "com.higino.lyceum.mobile.dev";
export const ACTIVITY = `${PACKAGE}/com.higino.lyceum.mobile.MainActivity`;
export const SERIAL = process.env.ANDROID_SERIAL || "";
export const CDP_PORT = Number(process.env.LYCEUM_CDP_PORT || 9222);

if (PACKAGE === "com.higino.lyceum.mobile") {
  throw new Error("Refusing to drive the release app; use the .dev build.");
}

export function adb(args, options = {}) {
  const full = SERIAL ? ["-s", SERIAL, ...args] : args;
  return execFileSync("adb", full, { encoding: options.binary ? "buffer" : "utf8", maxBuffer: 64 * 1024 * 1024, ...options });
}

export function shell(command) {
  return adb(["shell", command]).toString();
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function pidOf() {
  try {
    return shell(`pidof ${PACKAGE}`).trim().split(/\s+/)[0] || "";
  } catch {
    return ""; // pidof exits 1 while the process is not running yet
  }
}

export function forceStop() {
  shell(`am force-stop ${PACKAGE}`);
}

/** Cold start; returns the activity's TotalTime/WaitTime in ms. */
export function coldStart() {
  forceStop();
  const output = shell(`am start -W -n ${ACTIVITY}`);
  const total = Number(output.match(/TotalTime:\s*(\d+)/)?.[1] || NaN);
  const wait = Number(output.match(/WaitTime:\s*(\d+)/)?.[1] || NaN);
  return { total, wait, output };
}

export function screenshot(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const png = adb(["exec-out", "screencap", "-p"], { binary: true });
  fs.writeFileSync(file, png);
  return file;
}

export function resetFrameStats() {
  shell(`dumpsys gfxinfo ${PACKAGE} reset`);
}

/** Parses `dumpsys gfxinfo` (janky %, percentiles) for the dev package. */
export function frameStats() {
  const text = shell(`dumpsys gfxinfo ${PACKAGE}`);
  const num = (re) => Number(text.match(re)?.[1] ?? NaN);
  return {
    frames: num(/Total frames rendered:\s*(\d+)/),
    jankyPercent: num(/Janky frames:\s*\d+\s*\(([\d.]+)%\)/),
    p50: num(/50th percentile:\s*(\d+)ms/),
    p90: num(/90th percentile:\s*(\d+)ms/),
    p95: num(/95th percentile:\s*(\d+)ms/),
    p99: num(/99th percentile:\s*(\d+)ms/),
  };
}

export function memoryPssMb() {
  const text = shell(`dumpsys meminfo ${PACKAGE}`);
  const total = Number(text.match(/TOTAL PSS:\s*(\d+)/)?.[1] || text.match(/TOTAL\s+(\d+)/)?.[1] || NaN);
  return Math.round(total / 1024);
}

export function swipe(x1, y1, x2, y2, ms = 250) {
  shell(`input swipe ${x1} ${y1} ${x2} ${y2} ${ms}`);
}

export function tap(x, y) {
  shell(`input tap ${x} ${y}`);
}

export function back() {
  shell("input keyevent KEYCODE_BACK");
}

async function waitForDevtoolsSocket(timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const pid = pidOf();
    if (pid && shell("cat /proc/net/unix").includes(`webview_devtools_remote_${pid}`)) return pid;
    await sleep(300);
  }
  throw new Error("WebView DevTools socket not found (is the .dev build running?)");
}

export class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    ws.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) reject(new Error(message.error.message));
        else resolve(message.result);
      } else if (message.method) {
        for (const listener of this.listeners.get(message.method) || []) listener(message.params);
      }
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }

  on(method, listener) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(listener);
  }

  /** Evaluates an expression (string or function source) in the page. */
  async eval(expression, { awaitPromise = true } = {}) {
    const source = typeof expression === "function" ? `(${expression.toString()})()` : expression;
    const result = await this.send("Runtime.evaluate", { expression: source, awaitPromise, returnByValue: true });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    }
    return result.result.value;
  }

  async waitFor(expression, timeoutMs = 15000, intervalMs = 150) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      try {
        const value = await this.eval(expression);
        if (value) return { value, elapsed: Date.now() - start };
      } catch {
        /* page may be navigating */
      }
      await sleep(intervalMs);
    }
    throw new Error(`Timed out waiting for: ${expression}`);
  }

  close() {
    this.ws.close();
  }
}

export async function connectCdp() {
  const pid = await waitForDevtoolsSocket();
  spawnSync("adb", [...(SERIAL ? ["-s", SERIAL] : []), "forward", `tcp:${CDP_PORT}`, `localabstract:webview_devtools_remote_${pid}`]);
  let targets = [];
  for (let attempt = 0; attempt < 40 && !targets.some((t) => t.type === "page"); attempt += 1) {
    try {
      targets = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json`)).json();
    } catch {
      /* not ready */
    }
    if (!targets.some((t) => t.type === "page")) await sleep(250);
  }
  const page = targets.find((t) => t.type === "page");
  if (!page) throw new Error("No WebView page target");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });
  const cdp = new Cdp(ws);
  await cdp.send("Runtime.enable");
  return cdp;
}
