/**
 * Books that are not PDFs, read as pages: a native process (lyceum-reader, from
 * the lyceum-convert project) sets its pages for a look, as a PDF the viewer
 * loads from lyceum-pdf://, and ends. An open book costs no memory here but the
 * index of its lines; the pages are on the disk.
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import {
  engineLook,
  hasSettablePages,
  type PageLook,
  type PageSpot,
  type SetPages,
} from "../../src/core/page-reader/look";
import { PageLines, type PlaceHint } from "../../src/core/page-reader/lines";

const BINARY = process.platform === "win32" ? "lyceum-reader.exe" : "lyceum-reader";
/** The pages of a book left for another tab are kept this long, on the disk. */
const IDLE_MS = 15 * 60_000;
const MAX_IDLE = 8;
/** The engine holds some 150 MB while it works: it only waits for a next click. */
const LINGER_MS = 3_000;
/** Far above what the longest novels take (about 1.5 s). */
const ANSWER_LIMIT_MS = 60_000;

let binary: string | null | undefined;
/** Until the renderer says otherwise: files opened by the system arrive before it does. */
let enabled = true;

/** The engine, or null in builds that do not carry it. */
export function findPageEngine(): string | null {
  if (binary !== undefined) return binary;
  const candidates: string[] = [];
  if (process.env.LYCEUM_PAGE_ENGINE) candidates.push(process.env.LYCEUM_PAGE_ENGINE);
  const packaged = (process as { resourcesPath?: string }).resourcesPath;
  if (packaged) candidates.push(path.join(packaged, "page-engine", BINARY));
  let folder = path.dirname(fileURLToPath(import.meta.url));
  for (let up = 0; up < 6; up += 1) {
    candidates.push(path.join(folder, "resources", "page-engine", BINARY));
    folder = path.dirname(folder);
  }
  binary = candidates.find((candidate) => fs.existsSync(candidate)) ?? null;
  return binary;
}

/** Follows Settings → Reading, kept by the renderer. */
export function setPageReaderEnabled(value: boolean): void {
  enabled = value;
}

/** Whether this book opens as pages, so no EPUB copy has to be made for it. */
export function opensAsPages(filePath: string): boolean {
  return enabled && hasSettablePages(filePath) && findPageEngine() !== null;
}

interface Answer {
  error?: string;
  [key: string]: unknown;
}

let root = os.tmpdir();
let folder: string | null = null;
export function outputFolder(): string {
  // Made again if anything took it away: without it no book opens as pages.
  if (!folder || !fs.existsSync(folder)) {
    fs.mkdirSync(root, { recursive: true });
    folder = fs.mkdtempSync(path.join(root, `pages-${process.pid}-`));
  }
  return folder;
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Where the pages go: a folder on the disk, since the temporary one is often in
 * memory. Takes away what a crash left there, never the pages of an app still
 * open: a second one starts, and ends, each time a file is opened from outside.
 */
export function setPagesFolder(parent: string): void {
  fs.mkdirSync(parent, { recursive: true });
  root = parent;
  for (const name of fs.readdirSync(parent)) {
    if (!name.startsWith("pages-")) continue;
    const owner = Number(/^pages-(\d+)-/.exec(name)?.[1]);
    if (!owner || !isRunning(owner)) fs.rmSync(path.join(parent, name), { recursive: true, force: true });
  }
}

interface PagesFile {
  file: string;
  look: string;
  lines: PageLines;
  answer: SetPages;
}

class PageSession {
  idleTimer: ReturnType<typeof setTimeout> | null = null;
  users = 0;
  closed = false;
  private child: ChildProcessWithoutNullStreams | null = null;
  private sleepTimer: ReturnType<typeof setTimeout> | null = null;
  private awake: Promise<void> | null = null;
  private readonly waiting = new Map<number, (answer: Answer) => void>();
  private requests = 0;
  /** By address, the pages set and not let go yet, oldest first. */
  private readonly files = new Map<string, PagesFile>();
  private running = false;
  private next: { look: PageLook; at: string | PlaceHint; done: (result: SetPages | null) => void; fail: (error: Error) => void } | null = null;

  constructor(private readonly engine: string, readonly key: string, public filePath: string) {}

  private start(): void {
    const child = spawn(this.engine, [], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      // Memory it is done with goes back at once: half the peak, for 10% more time.
      env: { ...process.env, MIMALLOC_PURGE_DELAY: "0" },
    });
    this.child = child;
    const ended = (reason: string) => {
      // One put to sleep is not the current one any more.
      if (this.child === child) this.lose(reason);
    };
    child.on("error", (error) => ended(error.message));
    child.on("exit", (code, signal) => ended(`the page engine ended (${signal ?? code})`));
    child.stdin.on("error", () => undefined);
    child.stderr.on("data", (text: Buffer) => console.warn("[page-reader]", String(text).slice(0, 600)));
    createInterface({ input: child.stdout }).on("line", (line) => {
      try {
        const answer = JSON.parse(line) as Answer & { id: number };
        const done = this.waiting.get(answer.id);
        this.waiting.delete(answer.id);
        done?.(answer);
      } catch {
        // Not an answer.
      }
    });
  }

  /** The engine is gone; the pages it set are not, and the next look starts it again. */
  private lose(reason: string): void {
    const { child } = this;
    this.child = null;
    this.awake = null;
    const waiting = [...this.waiting.values()];
    this.waiting.clear();
    for (const done of waiting) done({ error: reason });
    child?.kill();
  }

  private wake(): Promise<void> {
    this.awake ??= (async () => {
      this.start();
      await this.ask({ op: "open", path: this.filePath });
    })();
    return this.awake;
  }

  /** Ends the engine soon, unless there is more to do. */
  private linger(): void {
    if (this.sleepTimer) clearTimeout(this.sleepTimer);
    this.sleepTimer = setTimeout(() => {
      if (this.waiting.size > 0 || this.running) return;
      const { child } = this;
      this.child = null;
      this.awake = null;
      child?.kill();
    }, LINGER_MS);
    this.sleepTimer.unref?.();
  }

  private ask(request: Record<string, unknown>): Promise<Answer> {
    if (this.closed || !this.child) return Promise.reject(new Error("the book is closed"));
    const { child } = this;
    const id = (this.requests += 1);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.child === child) this.lose("the page engine took too long");
      }, ANSWER_LIMIT_MS);
      this.waiting.set(id, (answer) => {
        clearTimeout(timer);
        if (answer.error) reject(new Error(answer.error));
        else resolve(answer);
      });
      child.stdin.write(`${JSON.stringify({ ...request, id })}\n`);
    });
  }

  /**
   * Pages for a look. Only the last one asked for matters: a look that waits
   * while another is being set gives way to a newer one, and resolves to null.
   */
  set(look: PageLook, at: string | PlaceHint): Promise<SetPages | null> {
    return new Promise((done, fail) => {
      this.next?.done(null);
      this.next = { look, at, done, fail };
      void this.run();
    });
  }

  private async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    while (this.next) {
      const { look, at, done, fail } = this.next;
      this.next = null;
      try {
        done(this.already(look, at) ?? await this.makeSurely(look, at));
      } catch (error) {
        fail(error instanceof Error ? error : new Error(String(error)));
      }
    }
    this.running = false;
    this.linger();
  }

  /** The newest pages, when they already have this look (a tab come back to). */
  private already(look: PageLook, at: string | PlaceHint): SetPages | null {
    const newest = [...this.files.values()].at(-1);
    if (newest?.look !== JSON.stringify(look) || !fs.existsSync(newest.file)) return null;
    const place = typeof at === "string" ? at : newest.lines.near(at);
    return { ...newest.answer, place, spot: newest.lines.find(place), milliseconds: 0 };
  }

  /** With a new engine if this one fails: a book only gives up when that fails too. */
  private async makeSurely(look: PageLook, at: string | PlaceHint): Promise<SetPages> {
    try {
      return await this.make(look, at);
    } catch (error) {
      if (this.closed) throw error;
      console.warn("[page-reader] starting the engine again:", error instanceof Error ? error.message : error);
      this.lose("the page engine starts again");
      return this.make(look, at);
    }
  }

  private async make(look: PageLook, at: string | PlaceHint): Promise<SetPages> {
    await this.wake();
    // The viewer only takes addresses of the form a document has.
    const name = randomBytes(32).toString("hex");
    const url = `lyceum-pdf://document/${name}.pdf`;
    const file = path.join(outputFolder(), `${name}.pdf`);
    const linesFile = path.join(outputFolder(), `${name}.lines`);
    const { id: _id, ...pages } = await this.ask({ op: "set", out: file, lines: linesFile, look: engineLook(look), at: { place: typeof at === "string" ? at : "0:0" } });
    const lines = new PageLines(await fs.promises.readFile(linesFile));
    fs.rm(linesFile, { force: true }, () => undefined);
    const answer = { ...(pages as unknown as SetPages), url };
    if (typeof at !== "string") {
      answer.place = lines.near(at);
      answer.spot = lines.find(answer.place);
    }
    this.files.set(url, { file, look: JSON.stringify(look), lines, answer });
    return answer;
  }

  /** The place in the text of a height (points) of a 0-based page. */
  place(page: number, top: number): string {
    const newest = [...this.files.values()].at(-1);
    if (!newest) throw new Error("no pages were set");
    return newest.lines.place(page, top);
  }

  /** Where places of the text are in some pages; null when those are gone. */
  spots(url: string, places: string[]): PageSpot[] | null {
    const lines = this.files.get(url)?.lines;
    return lines ? places.map((place) => lines.find(place)) : null;
  }

  file(url: string): string | undefined {
    return this.files.get(url)?.file;
  }

  /** Pages older than those on screen are not needed any more. */
  forgetBefore(shownUrl: string): void {
    const shown = [...this.files.keys()].indexOf(shownUrl);
    if (shown > 0) this.forget(shown);
  }

  forgetOlder(): void {
    this.forget(this.files.size - 1);
  }

  forgetAll(): void {
    this.forget(this.files.size);
  }

  private forget(count: number): void {
    for (const [url, { file }] of [...this.files].slice(0, Math.max(0, count))) {
      this.files.delete(url);
      fs.rm(file, { force: true }, () => undefined);
    }
  }

  private end(reason: string): void {
    if (this.closed) return;
    this.closed = true;
    if (this.sleepTimer) clearTimeout(this.sleepTimer);
    for (const done of this.waiting.values()) done({ error: reason });
    this.waiting.clear();
    this.forgetAll();
    if (sessions.get(this.key) === this) sessions.delete(this.key);
  }

  close(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.end("the book is closed");
    this.child?.kill();
  }
}

const plainFiles = new Map<string, Promise<string>>();

/** The pages of a look on white paper, to print or to save: the lines are where they are on screen. */
export function plainPagesFile(filePath: string, look: PageLook): Promise<string> {
  const plain: PageLook = { ...look, paper: "white" };
  const key = JSON.stringify([filePath, fs.statSync(filePath).mtimeMs, plain]);
  const make = async () => {
    const file = path.join(outputFolder(), `plain-${randomBytes(8).toString("hex")}.pdf`);
    await setPagesOnce(filePath, file, plain);
    return file;
  };
  const wanted = (plainFiles.get(key) ?? Promise.reject(new Error("not set yet")))
    .then((file) => { if (!fs.existsSync(file)) throw new Error("gone"); return file; })
    .catch(make);
  plainFiles.clear();
  plainFiles.set(key, wanted);
  return wanted;
}

/** The pages of a book, once, for its cover and its number of pages. */
export async function setPagesOnce(filePath: string, output: string, look: PageLook): Promise<{ pages: number; printed: number }> {
  const engine = findPageEngine();
  if (!engine) throw new Error("this build has no page engine");
  const requests = [
    { id: 1, op: "open", path: filePath },
    { id: 2, op: "set", out: output, look: engineLook(look), at: { place: "0:0" } },
  ];
  const child = spawn(engine, [], { stdio: ["pipe", "pipe", "ignore"], windowsHide: true, timeout: ANSWER_LIMIT_MS });
  child.stdin.on("error", () => undefined);
  child.stdin.end(requests.map((request) => `${JSON.stringify(request)}\n`).join(""));
  let text = "";
  child.stdout.on("data", (chunk: Buffer) => { text += chunk; });
  await new Promise<void>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", () => resolve());
  });
  const answers = text.split("\n").filter(Boolean).map((line) => JSON.parse(line) as Answer & Partial<SetPages> & { id: number });
  const failure = answers.find((answer) => answer.error);
  const pages = answers.find((answer) => answer.id === 2);
  if (failure || !pages) throw new Error(failure?.error ?? "the page engine ended");
  return { pages: pages.pages ?? 1, printed: pages.printed?.at(-1) ?? pages.pages ?? 1 };
}

const sessions = new Map<string, PageSession>();

/** The file of an open book was renamed: the engine reads it again when it wakes. */
export function movePageSessions(from: string, to: string): void {
  for (const session of sessions.values()) {
    if (session.filePath === from) session.filePath = to;
  }
}

/** The session of a view; opening a book already open there reuses it. */
export function openPageSession(key: string, filePath: string): PageSession {
  let session = sessions.get(key);
  if (!session) {
    const engine = findPageEngine();
    if (!engine) throw new Error("this build has no page engine");
    session = new PageSession(engine, key, filePath);
    sessions.set(key, session);
  } else if (session.users === 0) {
    session.forgetOlder();
  }
  if (session.idleTimer) clearTimeout(session.idleTimer);
  session.idleTimer = null;
  session.users += 1;
  return session;
}

/** The session of an open view, started again if its engine stopped. */
export function resumePageSession(key: string, filePath: () => string): PageSession {
  return sessions.get(key) ?? openPageSession(key, filePath());
}

export function getPageSession(key: string): PageSession {
  const session = sessions.get(key);
  if (!session) throw new Error("the book is not open");
  return session;
}

/** The view is gone. Its pages stay a while, for a quick return. */
export function releasePageSession(key: string): void {
  const session = sessions.get(key);
  if (!session) return;
  session.users = Math.max(0, session.users - 1);
  if (session.users > 0) return;
  if (session.idleTimer) clearTimeout(session.idleTimer);
  session.idleTimer = setTimeout(() => session.close(), IDLE_MS);
  session.idleTimer.unref?.();
  const idle = [...sessions.values()].filter((other) => other.users === 0);
  for (const old of idle.slice(0, Math.max(0, idle.length - MAX_IDLE))) old.close();
}

/** Closes the books of a window that no longer exists. */
export function closePageSessions(prefix = ""): void {
  for (const session of [...sessions.values()]) {
    if (session.key.startsWith(prefix)) session.close();
  }
  if (!prefix && folder) {
    fs.rmSync(folder, { recursive: true, force: true });
    folder = null;
  }
}

/** The file behind the address of pages set here, or null for any other document. */
export function pageFileForUrl(requestUrl: string): string | null {
  for (const session of sessions.values()) {
    const file = session.file(requestUrl);
    if (file) return file;
  }
  return null;
}
