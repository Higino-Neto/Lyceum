// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildLiveBridgeScript,
  buildRestoreScript,
  createBridgeNonce,
  LIVE_BRIDGE_PREFIX,
  LIVE_LIMITS,
  normalizeLang,
  parseLiveBridgeMessage,
} from "./liveSelectionBridge";

const NONCE = "0123456789abcdef0123456789abcdef";
const line = (payload: unknown, nonce = NONCE) => `${LIVE_BRIDGE_PREFIX}${nonce}:${JSON.stringify(payload)}`;

describe("parseLiveBridgeMessage", () => {
  it("accepts a well-formed selection and normalizes it", () => {
    const message = parseLiveBridgeMessage(line({
      t: "sel",
      text: "  courait\n ",
      sentence: "Le chat   courait vite.",
      context: "Le chat courait vite. Il pleuvait.",
      lang: "fr-FR",
      rect: { x: 10, y: 20, w: 30, h: 12 },
    }), NONCE);
    expect(message).toEqual({
      type: "selection",
      text: "courait",
      sentence: "Le chat courait vite.",
      context: "Le chat courait vite. Il pleuvait.",
      lang: "fr-FR",
      rect: { x: 10, y: 20, width: 30, height: 12 },
    });
  });

  it("rejects messages without the right nonce (forged by the page)", () => {
    expect(parseLiveBridgeMessage(line({ t: "clear" }, "deadbeef"), NONCE)).toBeNull();
    expect(parseLiveBridgeMessage(`${LIVE_BRIDGE_PREFIX}:${JSON.stringify({ t: "clear" })}`, NONCE)).toBeNull();
    expect(parseLiveBridgeMessage(JSON.stringify({ t: "clear" }), NONCE)).toBeNull();
    expect(parseLiveBridgeMessage(line({ t: "clear" }), "")).toBeNull();
  });

  it("rejects malformed payloads", () => {
    expect(parseLiveBridgeMessage(`${LIVE_BRIDGE_PREFIX}${NONCE}:{oops`, NONCE)).toBeNull();
    expect(parseLiveBridgeMessage(line([1, 2]), NONCE)).toBeNull();
    expect(parseLiveBridgeMessage(line({ t: "exec", code: "alert(1)" }), NONCE)).toBeNull();
    expect(parseLiveBridgeMessage(line({ t: "sel", text: "", rect: { x: 0, y: 0, w: 1, h: 1 } }), NONCE)).toBeNull();
    expect(parseLiveBridgeMessage(line({ t: "sel", text: "word", rect: { x: "0", y: 0, w: 1, h: 1 } }), NONCE)).toBeNull();
    expect(parseLiveBridgeMessage(line({ t: "sel", text: "word" }), NONCE)).toBeNull();
    expect(parseLiveBridgeMessage(line({ t: "scroll", fraction: "half" }), NONCE)).toBeNull();
    expect(parseLiveBridgeMessage(42, NONCE)).toBeNull();
    expect(parseLiveBridgeMessage(line({ t: "clear", pad: "x".repeat(LIVE_LIMITS.message) }), NONCE)).toBeNull();
  });

  it("bounds sizes, strips control characters and drops bad languages", () => {
    const message = parseLiveBridgeMessage(line({
      t: "sel",
      text: `a\u0000b${"c".repeat(1000)}`,
      sentence: "s",
      context: "",
      lang: "<script>",
      rect: { x: 1e9, y: -1e9, w: 5, h: 5 },
    }), NONCE);
    expect(message?.type).toBe("selection");
    if (message?.type !== "selection") return;
    expect(message.text.length).toBeLessThanOrEqual(LIVE_LIMITS.text);
    expect(message.text.startsWith("ab")).toBe(true);
    expect(message.lang).toBeNull();
    expect(message.rect.x).toBe(1e5);
    expect(message.rect.y).toBe(-1e5);
  });

  it("parses scroll positions and keeps only safe anchors", () => {
    expect(parseLiveBridgeMessage(line({ t: "scroll", fraction: 1.4, anchor: "sec-2", offset: 30 }), NONCE))
      .toEqual({ type: "scroll", fraction: 1, anchor: "sec-2", anchorOffset: 30, quote: null, quoteOffset: 0, heading: -1 });
    expect(parseLiveBridgeMessage(line({ t: "scroll", fraction: 0.5, anchor: "x\" onload=\"", offset: 30, quote: "  Il faisait   beau ", qoffset: 12, h: 3 }), NONCE))
      .toEqual({ type: "scroll", fraction: 0.5, anchor: null, anchorOffset: 0, quote: "Il faisait beau", quoteOffset: 12, heading: 3 });
  });

  it("parses the page outline", () => {
    expect(parseLiveBridgeMessage(line({ t: "outline", items: [{ l: 2, x: " Intro " }, { l: 9, x: "Deep" }, { l: 3, x: "" }, "bad"] }), NONCE))
      .toEqual({ type: "outline", headings: [{ level: 2, text: "Intro" }, { level: 6, text: "Deep" }] });
  });

  it("normalizes language tags", () => {
    expect(normalizeLang("pt-BR")).toBe("pt-BR");
    expect(normalizeLang("fr")).toBe("fr");
    expect(normalizeLang("")).toBeNull();
    expect(normalizeLang("x".repeat(40))).toBeNull();
  });
});

describe("bridge scripts", () => {
  afterEach(() => {
    delete (globalThis as Record<string, unknown>).__lyceumLive;
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("makes hex nonces", () => {
    expect(createBridgeNonce(new Uint8Array([0, 15, 255]))).toBe("000fff");
  });

  it("embeds restore data as JSON, never as code", () => {
    const script = buildRestoreScript({ fraction: 0.5, anchor: "\"); alert(1); (\"", anchorOffset: 10 });
    expect(script).not.toContain("alert(1)");
    expect(script).toContain('"anchor":null');
    expect(buildRestoreScript({ fraction: 7, anchor: "intro", anchorOffset: 1 })).toContain('"fraction":1');
  });

  it("runs as plain JavaScript and reports a selection with its sentence", () => {
    const debug = vi.spyOn(console, "debug").mockImplementation(() => undefined);
    vi.useFakeTimers();
    try {
      document.documentElement.setAttribute("lang", "fr");
      document.body.innerHTML = "<p id='p'>Il faisait beau. Le chat courait vite dans le jardin. Fin.</p>";
      expect(new Function(`return ${buildLiveBridgeScript(NONCE)}`)()).toBe(true);
      const text = document.getElementById("p")!.firstChild!;
      const start = text.textContent!.indexOf("courait");
      const range = document.createRange();
      range.setStart(text, start);
      range.setEnd(text, start + "courait".length);
      Object.defineProperty(range, "getBoundingClientRect", { value: () => ({ left: 5, top: 6, width: 7, height: 8 }) });
      document.getSelection()!.removeAllRanges();
      document.getSelection()!.addRange(range);
      document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      vi.advanceTimersByTime(50);
      const sent = debug.mock.calls.map(([value]) => parseLiveBridgeMessage(value, NONCE)).find((message) => message?.type === "selection");
      expect(sent).toMatchObject({ type: "selection", text: "courait", sentence: "Le chat courait vite dans le jardin.", lang: "fr" });
      // Injecting twice keeps a single bridge.
      expect(new Function(`return ${buildLiveBridgeScript(NONCE)}`)()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
