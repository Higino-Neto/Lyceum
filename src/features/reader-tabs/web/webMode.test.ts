// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  assessInteractivity,
  chooseInitialWebMode,
  loadWebMode,
  saveWebMode,
  WEB_MODE_STORAGE_KEY,
  webPageKey,
} from "./webMode";

const prose = "<p>" + "A calm paragraph of plain prose about reading on screens. ".repeat(12) + "</p>";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    data,
  };
}

describe("assessInteractivity", () => {
  it("treats a plain article as static, ignoring navigation chrome", () => {
    const html = `<html><body><header><nav><input type="search"><button>Menu</button><button>Theme</button><select></select></nav></header>
      <article><h1>Title</h1>${prose}${prose}</article><footer><iframe src="https://ads.example"></iframe></footer></body></html>`;
    expect(assessInteractivity(html)).toEqual({ interactive: false, signals: [] });
  });

  it("detects book generators and runtimes", () => {
    const cases: Array<[string, string]> = [
      ["jupyter-book", `<meta name="generator" content="Jupyter Book 1.0"><div class="cell_output">out</div>`],
      ["quarto", `<meta name="generator" content="quarto-1.4.550">`],
      ["bookdown", `<meta name="generator" content="bookdown 0.37 and GitBook 2.6.7">`],
      ["distill", `<d-article>${prose}</d-article>`],
      ["observable", `<script src="https://cdn.jsdelivr.net/npm/@observablehq/runtime@5"></script>`],
      ["pyodide", `<script src="https://cdn.jsdelivr.net/pyodide/v0.25.0/full/pyodide.js"></script>`],
    ];
    for (const [signal, head] of cases) {
      const report = assessInteractivity(`<html><head>${head}</head><body><main>${prose}</main></body></html>`);
      expect(report.interactive).toBe(true);
      expect(report.signals).toContain(signal);
    }
  });

  it("detects runtime math, widgets and form-heavy content", () => {
    expect(assessInteractivity(`<script src="https://cdn.jsdelivr.net/npm/mathjax@3/es5/tex-mml-chtml.js"></script><main>${prose}</main>`).signals).toContain("math-runtime");
    expect(assessInteractivity(`<main>${prose}<canvas id="plot"></canvas></main>`).signals).toContain("widgets");
    expect(assessInteractivity(`<main>${prose}<iframe src="https://www.youtube.com/embed/x"></iframe></main>`).signals).toContain("widgets");
    expect(assessInteractivity(`<main>${prose}<input type="range"><input type="number"><select></select></main>`).signals).toContain("controls");
    expect(assessInteractivity(`<main>${prose}<input type="checkbox"></main>`).interactive).toBe(false);
  });

  it("detects pages rendered entirely by scripts", () => {
    const report = assessInteractivity(`<html><body><div id="root"></div><script type="module" src="/assets/index.js"></script></body></html>`);
    expect(report.signals).toContain("script-rendered");
  });
});

describe("chooseInitialWebMode", () => {
  it("opens the reading view only for substantial, static articles", () => {
    expect(chooseInitialWebMode({ hasArticle: true, interactive: false })).toBe("reader");
    expect(chooseInitialWebMode({ hasArticle: true, interactive: true })).toBe("live");
    expect(chooseInitialWebMode({ hasArticle: false, interactive: false })).toBe("live");
    expect(chooseInitialWebMode({ hasArticle: false, interactive: true })).toBe("live");
  });
});

describe("remembered modes", () => {
  it("keys by URL without the fragment", () => {
    expect(webPageKey("https://d2l.ai/a.html#section-2")).toBe("https://d2l.ai/a.html");
    const storage = memoryStorage();
    saveWebMode("https://d2l.ai/a.html#x", "live", storage);
    expect(loadWebMode("https://d2l.ai/a.html", storage)).toBe("live");
    expect(loadWebMode("https://d2l.ai/b.html", storage)).toBeNull();
  });

  it("ignores corrupt storage and unavailable modes", () => {
    expect(loadWebMode("https://x.org", memoryStorage({ [WEB_MODE_STORAGE_KEY]: "{not json" }))).toBeNull();
    expect(loadWebMode("https://x.org/", memoryStorage({ [WEB_MODE_STORAGE_KEY]: JSON.stringify({ "https://x.org/": "archive" }) }))).toBeNull();
    expect(loadWebMode("https://x.org/", memoryStorage({ [WEB_MODE_STORAGE_KEY]: JSON.stringify({ "https://x.org/": "weird" }) }))).toBeNull();
  });

  it("keeps the most recent choices only", () => {
    const storage = memoryStorage();
    for (let index = 0; index < 450; index += 1) saveWebMode(`https://x.org/${index}`, "reader", storage);
    const stored = JSON.parse(storage.data.get(WEB_MODE_STORAGE_KEY)!);
    expect(Object.keys(stored)).toHaveLength(400);
    expect(loadWebMode("https://x.org/449", storage)).toBe("reader");
    expect(loadWebMode("https://x.org/0", storage)).toBeNull();
  });
});
