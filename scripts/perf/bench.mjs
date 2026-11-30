#!/usr/bin/env node
/**
 * Startup / reading benchmark for a packaged Lyceum build (Linux).
 *
 *   node scripts/perf/bench.mjs --app release/<v>/linux-unpacked/lyceum --label baseline
 *   node scripts/perf/bench.mjs ... --lowend        # pin every process to one CPU core
 *   node scripts/perf/compare.mjs perf-results/a.json perf-results/b.json
 *
 * Safety: every run uses a throwaway COPY of the real profile (~/.config/lyceum),
 * so vocabulary, progress and notes of the real profile are never touched.
 * The heavy book folders (library/, lyceum-packages/) are symlinked, not
 * copied, and only read. Renderer network is blocked through a dead proxy, so
 * the copy can neither sync nor rotate the Supabase refresh token (which would
 * log the real profile out); main-process Supabase never refreshes tokens.
 *
 * Each scenario launches a fresh app process, waits for an in-app performance
 * mark (src/lib/perfMarks.ts) through the DevTools protocol, then samples the
 * memory (PSS) and CPU time of the whole process tree.
 */
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const args = parseArgs(process.argv.slice(2));
const APP = path.resolve(required(args.app, "--app"));
const LABEL = args.label ?? "run";
const RUNS = Number(args.runs ?? 3);
const LOWEND = Boolean(args.lowend);
const SOURCE_PROFILE = args.profile ?? path.join(os.homedir(), ".config", "lyceum");
const OUT = args.out ?? path.join("perf-results", `${LABEL}${LOWEND ? "-lowend" : ""}.json`);
const PORT = Number(args.port ?? 9339);
const TIMEOUT_MS = Number(args.timeout ?? (LOWEND ? 90_000 : 45_000));

const BOOKS = {
  bigEpub: path.join(SOURCE_PROFILE, "library", "GuidorizziVol1-convertido.epub"),
  frenchEpub: path.join(SOURCE_PROFILE, "library", "Literature", "Qadehar le Sorcier (Le livre des étoiles 1) (Erik LHomme) (Z-Library).epub"),
  frenchHash: "d598be9caff0fd526e603e23fb5f8a647562e5794769b35fd7abc7786d381794",
  bigPdf: path.join(os.homedir(), "Downloads", "One Piece Vol 23-convertido_compressed.pdf"),
};

/** name -> how to launch and what "ready" means. */
const SCENARIOS = {
  "cold-dashboard": { file: null, mark: "lyceum:first-render", settle: true },
  "cold-epub-big": { file: BOOKS.bigEpub, mark: "lyceum:epub-rendered" },
  "cold-epub-french": { file: BOOKS.frenchEpub, mark: "lyceum:epub-rendered" },
  "cold-pdf-big": { file: BOOKS.bigPdf, mark: "lyceum:pdf-document-ready" },
  "learning-reader": { file: null, mark: "lyceum:first-render", then: openLearningTab },
  "library": { file: null, mark: "lyceum:first-render", then: openLibrary },
};

const selected = (args.scenarios ? String(args.scenarios).split(",") : Object.keys(SCENARIOS));

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

async function main() {
  if (!fs.existsSync(APP)) throw new Error(`App not found: ${APP}`);
  ensureNoLyceumRunning();
  const profile = prepareProfile();
  console.log(`[bench] ${LABEL}${LOWEND ? " (low-end: 1 core)" : ""} — ${RUNS} runs + 1 warm-up per scenario`);
  console.log(`[bench] profile copy: ${profile}`);

  const prewarmSeconds = await prewarm(profile);

  const results = { prewarmSeconds, label: LABEL, lowend: LOWEND, app: APP, date: new Date().toISOString(), host: hostInfo(), scenarios: {} };
  try {
    for (const name of selected) {
      const scenario = SCENARIOS[name];
      if (!scenario) throw new Error(`Unknown scenario ${name}`);
      if (scenario.file && !fs.existsSync(scenario.file)) {
        console.warn(`[bench] skipping ${name}: missing ${scenario.file}`);
        continue;
      }
      const runs = [];
      for (let index = 0; index <= RUNS; index += 1) {
        let run;
        try {
          run = await runScenario(name, scenario, profile);
        } catch (error) {
          run = { failed: true, error: error.message };
        }
        if (run.failed) {
          console.log(`[bench] ${name} ${index === 0 ? "warm-up" : `#${index}`}: FAILED (${run.error})`);
          if (index > 0) runs.push(run);
          continue;
        }
        if (index === 0) {
          console.log(`[bench] ${name} warm-up: ${fmt(run.readyMs)} ms`);
          continue;
        }
        runs.push(run);
        console.log(`[bench] ${name} #${index}: ready ${fmt(run.readyMs)} ms, firstRender ${fmt(run.firstRenderMs)} ms, PSS ${fmt(run.pssMb)} MB, CPU ${fmt(run.cpuMs)} ms`);
      }
      const ok = runs.filter((run) => !run.failed);
      results.scenarios[name] = { runs, failures: runs.length - ok.length, median: medians(ok) };
    }
  } finally {
    fs.rmSync(profile, { recursive: true, force: true });
  }

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
  console.log(`[bench] wrote ${OUT}`);
  printSummary(results);
}

/**
 * One launch left open until background work settles (library scan, caches),
 * like the user's first launch after installing an update. Every measured run
 * then starts from the state the user lives in day to day. A build that redoes
 * that work on every launch keeps paying for it in the measured runs.
 */
async function prewarm(profile) {
  const maxMs = Number(args["prewarm-max"] ?? 300_000);
  const child = spawn(APP, [`--user-data-dir=${profile}`, "--proxy-server=http://127.0.0.1:9", "--proxy-bypass-list=<-loopback>"], { stdio: "ignore" });
  const started = Date.now();
  let previous = 0;
  let quietSince = 0;
  await sleep(5000);
  while (Date.now() - started < maxMs) {
    const { cpuMs } = processTreeUsage(profile);
    const busy = cpuMs - previous > 200; // more than 10% of a core over 2 s
    previous = cpuMs;
    if (busy) quietSince = 0;
    else if (!quietSince) quietSince = Date.now();
    else if (Date.now() - quietSince >= 8000) break;
    await sleep(2000);
  }
  const seconds = Math.round((Date.now() - started) / 1000);
  console.log(`[bench] prewarm: ${seconds} s until background work settled`);
  await stop(child, profile);
  return seconds;
}

function prepareProfile() {
  const target = fs.mkdtempSync(path.join(os.tmpdir(), "lyceum-bench-"));
  const linked = new Set(["library", "lyceum-packages"]);
  const skipped = new Set(["Cache", "Code Cache", "GPUCache", "DawnCache", "DawnGraphiteCache", "DawnWebGPUCache", "reader-cache", "logs", "Crashpad", "SingletonLock", "SingletonCookie", "SingletonSocket"]);
  for (const entry of fs.readdirSync(SOURCE_PROFILE)) {
    const from = path.join(SOURCE_PROFILE, entry);
    const to = path.join(target, entry);
    if (linked.has(entry)) fs.symlinkSync(from, to);
    else if (!skipped.has(entry)) fs.cpSync(from, to, { recursive: true, dereference: false, errorOnExist: false });
  }
  // The copy sees its library at <copy>/library: point the records there too,
  // or the startup scan would treat every book as new and re-hash the whole
  // library (which no real launch does).
  const from = path.join(SOURCE_PROFILE, "library").replaceAll("'", "''");
  const to = path.join(target, "library").replaceAll("'", "''");
  execFileSync("sqlite3", [path.join(target, "app.db"), `
    UPDATE documents SET filePath = '${to}' || substr(filePath, ${from.length + 1}) WHERE filePath LIKE '${from}/%';
    UPDATE documents SET folderPath = '${to}' || substr(folderPath, ${from.length + 1}) WHERE folderPath LIKE '${from}%';
  `]);
  return target;
}

/** Books inside the real library are opened through the copy's library path. */
function inProfile(filePath, profile) {
  const libraryRoot = path.join(SOURCE_PROFILE, "library");
  return filePath.startsWith(`${libraryRoot}/`) ? path.join(profile, "library", filePath.slice(libraryRoot.length + 1)) : filePath;
}

var currentProfile = ""; // var: read before this line runs (main() starts at the top)

async function runScenario(name, scenario, profile) {
  currentProfile = profile;
  const appArgs = [
    `--user-data-dir=${profile}`,
    `--remote-debugging-port=${PORT}`,
    "--proxy-server=http://127.0.0.1:9",
    "--proxy-bypass-list=<-loopback>",
  ];
  if (scenario.file) appArgs.push(inProfile(scenario.file, profile));
  const command = LOWEND ? "taskset" : APP;
  const commandArgs = LOWEND ? ["-c", "0", APP, ...appArgs] : appArgs;

  const startedAt = Date.now();
  const child = spawn(command, commandArgs, { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ELECTRON_ENABLE_LOGGING: "0" } });
  const mainPerf = {};
  let output = "";
  const onData = (chunk) => {
    output += chunk;
    for (const match of String(chunk).matchAll(/\[Perf\] ([\w-]+) (\d+)/g)) mainPerf[match[1]] = Number(match[2]);
  };
  child.stdout.on("data", onData);
  child.stderr.on("data", onData);

  try {
    const cdp = await connect(startedAt);
    await waitForMark(cdp, scenario.mark);
    let readyMs;
    let firstRenderMs = markWall(await marks(cdp), "lyceum:first-render", startedAt);
    if (scenario.then) {
      readyMs = await scenario.then(cdp);
    } else if (scenario.settle) {
      readyMs = (await waitForSettled(cdp)) - startedAt;
    } else {
      readyMs = markWall(await marks(cdp), scenario.mark, startedAt);
    }
    firstRenderMs ??= markWall(await marks(cdp), "lyceum:first-render", startedAt);
    // Let background work (scans, indexing) run so memory/CPU include it.
    await sleep(LOWEND ? 4000 : 2500);
    const usage = processTreeUsage(profile);
    cdp.close();
    return { readyMs, firstRenderMs, mainPerf, ...usage };
  } catch (error) {
    console.error(`[bench] ${name} failed:`, error.message, "\n", output.slice(-1500));
    throw error;
  } finally {
    await stop(child, profile);
  }
}

/** In-app navigation to a restored learning (.lyceum) tab of the French book. */
async function openLearningTab(cdp) {
  const tabs = {
    version: 2,
    activeTabId: "bench-learning",
    splits: [],
    tabs: [
      { id: "bench-learning", kind: "book", position: 0, fileHash: BOOKS.frenchHash, fileName: "Qadehar le Sorcier", fileType: "lyceum", filePath: inProfile(BOOKS.frenchEpub, currentProfile), source: "library" },
      { id: "bench-big-epub", kind: "book", position: 1, fileHash: "big", fileName: "Guidorizzi", fileType: "epub", filePath: inProfile(BOOKS.bigEpub, currentProfile), source: "library" },
    ],
  };
  const start = await cdp.eval(`(() => { localStorage.setItem("lyceum_document_tabs", ${JSON.stringify(JSON.stringify(tabs))}); const t = performance.now(); location.hash = "#/reading"; return t; })()`);
  return (await waitForMarkAfter(cdp, "lyceum:learning-rendered", start)) - start;
}

async function openLibrary(cdp) {
  await waitForSettled(cdp);
  // DOM-based on purpose: works the same on builds with and without marks.
  const startWall = Date.now();
  await cdp.eval(`location.hash = "#/library"`);
  const deadline = Date.now() + TIMEOUT_MS;
  while (Date.now() < deadline && !(await cdp.eval(`Boolean(document.querySelector("[data-library-shell]"))`).catch(() => false))) {
    await sleep(25);
  }
  return (await waitForSettled(cdp)) - startWall;
}

async function connect(startedAt) {
  const deadline = startedAt + TIMEOUT_MS;
  while (Date.now() < deadline) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      const page = list.find((target) => target.type === "page" && !target.url.startsWith("devtools"));
      if (page) return await openSocket(page.webSocketDebuggerUrl);
    } catch {
      // not listening yet
    }
    await sleep(25);
  }
  throw new Error("DevTools endpoint never came up");
}

function openSocket(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    let id = 0;
    const pending = new Map();
    ws.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (message.id && pending.has(message.id)) {
        pending.get(message.id)(message);
        pending.delete(message.id);
      }
    });
    ws.addEventListener("error", () => reject(new Error("CDP socket error")));
    ws.addEventListener("open", () => resolve({
      async eval(expression) {
        const message = await new Promise((done) => {
          const next = ++id;
          pending.set(next, done);
          ws.send(JSON.stringify({ id: next, method: "Runtime.evaluate", params: { expression, returnByValue: true, awaitPromise: true } }));
        });
        if (message.result?.exceptionDetails) throw new Error(message.result.exceptionDetails.text);
        return message.result?.result?.value;
      },
      close() {
        try { ws.close(); } catch { /* closed */ }
      },
    }));
  });
}

async function marks(cdp) {
  try {
    return JSON.parse(await cdp.eval(`JSON.stringify(performance.getEntriesByType("mark").map((m) => ({ name: m.name, startTime: m.startTime, origin: performance.timeOrigin })))`));
  } catch {
    return []; // page navigating
  }
}

function markWall(list, name, startedAt) {
  const mark = list.find((entry) => entry.name === name);
  return mark ? mark.origin + mark.startTime - startedAt : undefined;
}

async function waitForMark(cdp, name) {
  const deadline = Date.now() + TIMEOUT_MS;
  while (Date.now() < deadline) {
    if ((await marks(cdp)).some((entry) => entry.name === name)) return;
    await sleep(25);
  }
  const hash = await cdp.eval("location.hash").catch(() => "?");
  throw new Error(`Timed out waiting for ${name} (at ${hash})`);
}

/** startTime of the first `name` mark recorded after `after` (same page). */
async function waitForMarkAfter(cdp, name, after) {
  const deadline = Date.now() + TIMEOUT_MS;
  while (Date.now() < deadline) {
    const mark = (await marks(cdp)).find((entry) => entry.name === name && entry.startTime >= after);
    if (mark) return mark.startTime;
    await sleep(25);
  }
  throw new Error(`Timed out waiting for ${name}`);
}

/** Wall time when the DOM stopped changing and no spinner is visible (quiet for 600 ms). */
async function waitForSettled(cdp) {
  const deadline = Date.now() + TIMEOUT_MS;
  let lastSignature = "";
  let lastChange = Date.now();
  while (Date.now() < deadline) {
    const signature = await cdp.eval(`document.querySelectorAll("*").length + ":" + document.querySelectorAll("main .animate-spin, main [aria-busy=true]").length`).catch(() => "");
    const busy = !signature || !signature.endsWith(":0");
    if (signature !== lastSignature || busy) {
      if (signature !== lastSignature) lastChange = Date.now();
      lastSignature = signature;
    } else if (Date.now() - lastChange >= 600) {
      return lastChange;
    }
    await sleep(30);
  }
  return lastChange;
}

function lyceumPids(profile) {
  try {
    return execFileSync("pgrep", ["-f", "--", `--user-data-dir=${profile}`], { encoding: "utf8" }).trim().split("\n").filter(Boolean).map(Number);
  } catch {
    return [];
  }
}

function processTreeUsage(profile) {
  let pssKb = 0;
  let ticks = 0;
  const byType = {};
  const pids = lyceumPids(profile);
  for (const pid of pids) {
    try {
      const cmdline = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8");
      const type = /--type=([\w-]+)/.exec(cmdline)?.[1] ?? "main";
      const subtype = /--utility-sub-type=([\w.]+)/.exec(cmdline)?.[1];
      const key = subtype ? `${type}:${subtype.split(".").pop()}` : type;
      const rollup = fs.readFileSync(`/proc/${pid}/smaps_rollup`, "utf8");
      pssKb += Number(/^Pss:\s+(\d+)/m.exec(rollup)?.[1] ?? 0);
      const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
      const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      const own = Number(fields[11]) + Number(fields[12]); // utime + stime
      ticks += own;
      byType[key] = (byType[key] ?? 0) + own * 10;
    } catch {
      // process exited
    }
  }
  const hz = 100;
  return { pssMb: pssKb / 1024, cpuMs: (ticks / hz) * 1000, processes: pids.length, cpuByProcess: byType };
}

async function stop(child, profile) {
  child.kill("SIGTERM");
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline && lyceumPids(profile).length > 0) await sleep(100);
  for (const pid of lyceumPids(profile)) {
    try { process.kill(pid, "SIGKILL"); } catch { /* gone */ }
  }
  await sleep(300);
}

function ensureNoLyceumRunning() {
  try {
    execFileSync("pgrep", ["-x", "lyceum"]);
    throw new Error("Close Lyceum before benchmarking (CPU contention skews results).");
  } catch (error) {
    if (error.message.startsWith("Close")) throw error;
  }
}

function medians(runs) {
  const keys = new Set();
  for (const run of runs) for (const [key, value] of Object.entries(run)) if (typeof value === "number") keys.add(key);
  const result = {};
  for (const key of keys) result[key] = median(runs.map((run) => run[key]).filter((value) => typeof value === "number"));
  const mainKeys = new Set(runs.flatMap((run) => Object.keys(run.mainPerf ?? {})));
  result.mainPerf = {};
  for (const key of mainKeys) result.mainPerf[key] = median(runs.map((run) => run.mainPerf?.[key]).filter((value) => typeof value === "number"));
  return result;
}

function median(values) {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function printSummary(results) {
  console.log(`\n${results.label}${results.lowend ? " (low-end)" : ""}`);
  console.log("scenario".padEnd(20), "ready ms".padStart(10), "1st render".padStart(11), "PSS MB".padStart(8), "CPU ms".padStart(8));
  for (const [name, { median: m, failures }] of Object.entries(results.scenarios)) {
    console.log(name.padEnd(20), fmt(m.readyMs).padStart(10), fmt(m.firstRenderMs).padStart(11), fmt(m.pssMb).padStart(8), fmt(m.cpuMs).padStart(8), failures ? `  ${failures} failed` : "");
  }
}

function hostInfo() {
  return { cpus: os.cpus().length, model: os.cpus()[0]?.model, memGb: Math.round(os.totalmem() / 1e9), kernel: os.release() };
}

function fmt(value) {
  return typeof value === "number" ? String(Math.round(value)) : "—";
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function required(value, flag) {
  if (!value) throw new Error(`Missing ${flag}`);
  return value;
}

function parseArgs(list) {
  const parsed = {};
  for (let index = 0; index < list.length; index += 1) {
    const item = list[index];
    if (!item.startsWith("--")) continue;
    const key = item.slice(2);
    const next = list[index + 1];
    if (next && !next.startsWith("--")) {
      parsed[key] = next;
      index += 1;
    } else {
      parsed[key] = true;
    }
  }
  return parsed;
}
