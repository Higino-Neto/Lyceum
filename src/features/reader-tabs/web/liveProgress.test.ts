import { describe, expect, it } from "vitest";
import {
  clampLiveZoom,
  LIVE_PROGRESS_STORAGE_KEY,
  LIVE_ZOOM,
  LIVE_ZOOM_STORAGE_KEY,
  loadLiveProgress,
  loadLiveZoom,
  normalizeLiveProgress,
  parseLiveProgressMap,
  saveLiveProgress,
  saveLiveZoom,
  serializeLiveProgress,
} from "./liveProgress";

function memoryStorage() {
  const data = new Map<string, string>();
  return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => void data.set(key, value), data };
}

describe("live reading progress", () => {
  it("round-trips through serialization", () => {
    const map = { "https://d2l.ai/a.html": { fraction: 0.42, anchor: "linear-regression", anchorOffset: 120, updatedAt: 1000 } };
    expect(parseLiveProgressMap(serializeLiveProgress(map))).toEqual(map);
  });

  it("normalizes and rejects bad entries", () => {
    expect(normalizeLiveProgress({ fraction: 3, anchor: null })).toEqual({ fraction: 1, anchor: null, anchorOffset: 0, updatedAt: 0 });
    expect(normalizeLiveProgress({ fraction: "0.5" })).toBeNull();
    expect(normalizeLiveProgress({ fraction: Number.NaN })).toBeNull();
    expect(normalizeLiveProgress(null)).toBeNull();
    // Anchors are element ids used with getElementById: no quotes, spaces or markup.
    expect(normalizeLiveProgress({ fraction: 0.2, anchor: "a\"><script>", anchorOffset: 50 })?.anchor).toBeNull();
    expect(normalizeLiveProgress({ fraction: 0.2, anchor: "a\"><script>", anchorOffset: 50 })?.anchorOffset).toBe(0);
    expect(parseLiveProgressMap("[1,2]")).toEqual({});
    expect(parseLiveProgressMap("garbage")).toEqual({});
  });

  it("saves per URL (fragment ignored) and loads it back", () => {
    const storage = memoryStorage();
    saveLiveProgress("https://jupyterbook.org/en/stable/intro.html#top", { fraction: 0.3, anchor: "intro", anchorOffset: 12 }, storage, 5);
    expect(loadLiveProgress("https://jupyterbook.org/en/stable/intro.html", storage)).toEqual({ fraction: 0.3, anchor: "intro", anchorOffset: 12, updatedAt: 5 });
    expect(JSON.parse(storage.data.get(LIVE_PROGRESS_STORAGE_KEY)!)).toHaveProperty(["https://jupyterbook.org/en/stable/intro.html"]);
  });

  it("caps the number of remembered pages", () => {
    const storage = memoryStorage();
    for (let index = 0; index < 520; index += 1) saveLiveProgress(`https://x.org/${index}`, { fraction: 0.5, anchor: null, anchorOffset: 0 }, storage);
    expect(Object.keys(JSON.parse(storage.data.get(LIVE_PROGRESS_STORAGE_KEY)!))).toHaveLength(500);
    expect(loadLiveProgress("https://x.org/0", storage)).toBeNull();
    expect(loadLiveProgress("https://x.org/519", storage)?.fraction).toBe(0.5);
  });
});

describe("live zoom", () => {
  it("clamps and rounds", () => {
    expect(clampLiveZoom(10)).toBe(LIVE_ZOOM.max);
    expect(clampLiveZoom(0.01)).toBe(LIVE_ZOOM.min);
    expect(clampLiveZoom(1.1000000001)).toBe(1.1);
    expect(clampLiveZoom("2")).toBe(LIVE_ZOOM.default);
  });

  it("is remembered per tab and the default is not stored", () => {
    const storage = memoryStorage();
    saveLiveZoom("tab-1", 1.5, storage);
    saveLiveZoom("tab-2", 1, storage);
    expect(loadLiveZoom("tab-1", storage)).toBe(1.5);
    expect(loadLiveZoom("tab-2", storage)).toBe(1);
    expect(Object.keys(JSON.parse(storage.data.get(LIVE_ZOOM_STORAGE_KEY)!))).toEqual(["tab-1"]);
  });
});
