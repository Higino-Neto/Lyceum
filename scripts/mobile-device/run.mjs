// Runs the main mobile flows on the USB device against the ".dev" build and
// records metrics + screenshots (outside the repo).
//
//   node scripts/mobile-device/run.mjs [--label after-phase-1] [--legacy]
//        [--pdf "Of_the_Imitation_of_Christ"] [--out <dir>]
//
// Metrics: cold start to the home screen, library scroll frames, opening and
// reopening a PDF, PDF scroll frames, pinch zoom, memory while reading.
// The v3 UI exposes data-testid hooks; --legacy targets the 1.x UI by text.
import fs from "node:fs";
import path from "node:path";
import {
  ACTIVITY, connectCdp, frameStats, memoryPssMb, resetFrameStats, screenshot, shell, sleep, swipe, forceStop, back,
} from "./lib.mjs";

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};
const legacy = args.includes("--legacy");
const label = flag("label", legacy ? "legacy" : "v3");
const pdfTitle = flag("pdf", "Of_the_Imitation_of_Christ");
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const outDir = flag("out", path.join(process.env.HOME, "dev/lyceum-parity/mobile-runs", `${stamp}-${label}`));
fs.mkdirSync(outDir, { recursive: true });
const results = { label, legacy, startedAt: new Date().toISOString(), metrics: {} };
const shot = (name) => screenshot(path.join(outDir, `${name}.png`));
const record = (name, value) => {
  results.metrics[name] = value;
  console.log(`${name}:`, JSON.stringify(value));
};

const ui = legacy ? {
  homeReady: `!!document.querySelector("nav button") && !document.querySelector(".mobile-app-skeleton")`,
  openLibrary: `[...document.querySelectorAll("nav button")].find(b => /Biblioteca|Library/.test(b.innerText))?.click(), true`,
  libraryReady: `document.body.innerText.includes("volumes")`,
  openBook: (title) => `(() => { const el = [...document.querySelectorAll("p,h3,span")].find(n => n.textContent.trim() === ${JSON.stringify(title)}); if (!el) return false; (el.closest("button,[role=button],article") || el).click(); return true; })()`,
  pdfReady: `(() => { const c = document.querySelector("canvas"); return !!c && c.width > 0 && c.height > 0; })()`,
  scrollContainer: null,
} : {
  homeReady: `!!document.querySelector('[data-testid="home-ready"]')`,
  openLibrary: `document.querySelector('[data-testid="tab-library"]')?.click(), true`,
  libraryReady: `!!document.querySelector('[data-testid="library-ready"]')`,
  openBook: (title) => `(() => { const el = [...document.querySelectorAll('[data-testid="book-item"]')].find(n => n.dataset.title === ${JSON.stringify(title)}); if (!el) return false; el.click(); return true; })()`,
  pdfReady: `!!document.querySelector('[data-testid="reader-ready"]')`,
};

async function coldStartToHome() {
  forceStop();
  await sleep(800);
  const t0 = Date.now();
  shell(`am start -n ${ACTIVITY}`);
  const cdp = await connectCdp();
  await cdp.waitFor(ui.homeReady, 30000, 50);
  return { cdp, ms: Date.now() - t0 };
}

async function main() {
  // 1. Cold start (median of 3).
  const starts = [];
  let cdp;
  for (let run = 0; run < 3; run += 1) {
    cdp?.close();
    const result = await coldStartToHome();
    cdp = result.cdp;
    starts.push(result.ms);
  }
  starts.sort((a, b) => a - b);
  record("coldStartToHomeMs", { median: starts[1], runs: starts });
  await sleep(1500);
  shot("01-home");

  // 2. Library scroll.
  await cdp.eval(ui.openLibrary);
  await cdp.waitFor(ui.libraryReady, 10000);
  await sleep(1200);
  shot("02-library");
  resetFrameStats();
  for (let i = 0; i < 6; i += 1) { swipe(360, 1250, 360, 450, 300); await sleep(350); }
  for (let i = 0; i < 6; i += 1) { swipe(360, 450, 360, 1250, 300); await sleep(350); }
  record("libraryScroll", frameStats());

  // 3. Open a PDF (first open after cold start).
  const openStart = Date.now();
  const clicked = await cdp.eval(ui.openBook(pdfTitle));
  if (!clicked) throw new Error(`Book not found: ${pdfTitle}`);
  await cdp.waitFor(ui.pdfReady, 60000, 50);
  record("pdfFirstOpenMs", Date.now() - openStart);
  await sleep(2500);
  shot("03-pdf-open");

  // 4. PDF scroll / page turns.
  resetFrameStats();
  for (let i = 0; i < 10; i += 1) { swipe(360, 1200, 360, 400, 250); await sleep(400); }
  record("pdfScroll", frameStats());
  shot("04-pdf-scrolled");
  record("pdfMemoryPssMb", memoryPssMb());

  // 5. Pinch zoom through DevTools multi-touch.
  resetFrameStats();
  const pinchStart = Date.now();
  const steps = 18;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 300, y: 700, id: 1 }, { x: 420, y: 700, id: 2 }] });
  for (let i = 1; i <= steps; i += 1) {
    const d = 60 + i * 9;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 360 - d, y: 700, id: 1 }, { x: 360 + d, y: 700, id: 2 }] });
    await sleep(16);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  const gestureMs = Date.now() - pinchStart;
  let sharpMs = null;
  if (!legacy) {
    const sharp = await cdp.waitFor(`document.querySelector('[data-testid="reader-ready"]')?.dataset.zoomSettled === "1"`, 5000, 20).catch(() => null);
    sharpMs = sharp ? sharp.elapsed : null;
  }
  record("pdfPinch", { gestureMs, sharpAfterReleaseMs: sharpMs, frames: frameStats() });
  await sleep(1200);
  shot("05-pdf-pinched");

  // 6. Reopen the same book (known book).
  back();
  await sleep(1500);
  await cdp.waitFor(ui.libraryReady, 10000).catch(() => cdp.eval(ui.openLibrary));
  const reopenStart = Date.now();
  await cdp.eval(ui.openBook(pdfTitle));
  await cdp.waitFor(ui.pdfReady, 60000, 50);
  record("pdfReopenMs", Date.now() - reopenStart);
  await sleep(1000);
  shot("06-pdf-reopened");
  back();
  await sleep(1500);
  shot("07-after-close");
  record("appMemoryPssMb", memoryPssMb());

  cdp.close();
  results.finishedAt = new Date().toISOString();
  fs.writeFileSync(path.join(outDir, "metrics.json"), JSON.stringify(results, null, 2));
  console.log(`Saved to ${outDir}`);
}

main().catch((error) => {
  console.error(error);
  fs.writeFileSync(path.join(outDir, "metrics.json"), JSON.stringify({ ...results, error: String(error) }, null, 2));
  process.exitCode = 1;
});
