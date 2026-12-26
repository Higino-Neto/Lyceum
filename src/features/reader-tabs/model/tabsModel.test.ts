import { describe, expect, it } from "vitest";
import type { TabLocation } from "../../../types/DocumentTab";
import {
  closeOtherTabs,
  closeTab,
  createSplit,
  createTab,
  dropTabOnZone,
  EMPTY_TABS_STATE,
  evictBuffers,
  getVisibleTabIds,
  goBack,
  goForward,
  findTabByLocation,
  followWebNavigation,
  insertTab,
  isSameLocation,
  navigateTab,
  reorderTabs,
  setSplitRatio,
  swapSplitSides,
  unsplitTab,
  type TabsState,
} from "./tabsModel";
import { parseStoredTabs, serializeTabs } from "./tabsStorage";
import { NOTES_LOCATION, webLocation } from "./locations";

function book(hash: string, fileType: TabLocation["fileType"] = "pdf"): TabLocation {
  return { kind: "book", fileHash: hash, fileName: `${hash}.${fileType}`, fileType, source: "local", filePath: `/b/${hash}` };
}

function stateWith(...ids: string[]): TabsState {
  return ids.reduce(
    (state, id) => insertTab(state, createTab(book(id), { id })),
    EMPTY_TABS_STATE,
  );
}

const order = (state: TabsState) => state.tabs.map((tab) => tab.id);

describe("tabsModel", () => {
  it("activates inserted tabs and keeps positions in sync", () => {
    const state = stateWith("a", "b", "c");
    expect(state.activeTabId).toBe("c");
    expect(state.tabs.map((tab) => [tab.position, tab.isActive])).toEqual([[0, false], [1, false], [2, true]]);
  });

  it("closing the active tab picks the right neighbour, then the left one", () => {
    let state = activate(stateWith("a", "b", "c"), "b");
    state = closeTab(state, "b");
    expect(state.activeTabId).toBe("c");
    state = closeTab(state, "c");
    expect(state.activeTabId).toBe("a");
  });

  it("closing a split tab focuses its partner and dissolves the pair", () => {
    let state = createSplit(stateWith("a", "b", "c"), "a", "c", "right");
    state = closeTab(state, "c");
    expect(state.activeTabId).toBe("a");
    expect(state.splits).toEqual([]);
  });

  it("keeps split pairs adjacent and moves them as one block", () => {
    let state = createSplit(stateWith("a", "b", "c", "d"), "a", "d", "right");
    expect(order(state)).toEqual(["a", "d", "b", "c"]);
    state = reorderTabs(state, "d", "c");
    expect(order(state)).toEqual(["b", "c", "a", "d"]);
    state = reorderTabs(state, "b", "d");
    expect(order(state)).toEqual(["c", "a", "d", "b"]);
  });

  it("drops on the edges to split with the visible tab", () => {
    let state = activate(stateWith("a", "b", "c"), "a");
    state = dropTabOnZone(state, "c", "left");
    expect(getVisibleTabIds(state)).toEqual(["c", "a"]);
    expect(state.activeTabId).toBe("c");

    // Replacing one side keeps the other one and the ratio.
    state = setSplitRatio(state, "a", 0.7);
    state = dropTabOnZone(state, "b", "left");
    expect(getVisibleTabIds(state)).toEqual(["b", "a"]);
    expect(state.splits[0].ratio).toBe(0.7);

    // Dragging a visible tab to the other side swaps the panes.
    state = dropTabOnZone(state, "b", "right");
    expect(getVisibleTabIds(state)).toEqual(["a", "b"]);
  });

  it("dropping the visible tab on an edge pairs it with the most recent other tab", () => {
    let state = activate(stateWith("a", "b", "c"), "a");
    state = activate(state, "c");
    state = dropTabOnZone(state, "c", "right");
    expect(getVisibleTabIds(state)).toEqual(["a", "c"]);
  });

  it("dropping in the center shows only that tab", () => {
    let state = createSplit(stateWith("a", "b"), "a", "b", "right");
    state = dropTabOnZone(state, "b", "center");
    expect(getVisibleTabIds(state)).toEqual(["b"]);
    expect(state.splits).toEqual([]);
  });

  it("ignores edge drops when there is nothing to pair with", () => {
    const state = stateWith("a");
    expect(dropTabOnZone(state, "a", "left")).toBe(state);
  });

  it("navigates with back/forward history", () => {
    const newTab = createTab({ kind: "newtab", fileHash: "", fileName: "", fileType: "pdf", source: "local" }, { id: "n" });
    let state = insertTab(EMPTY_TABS_STATE, newTab);
    state = navigateTab(state, "n", book("a"));
    // The empty new tab page is not kept in history.
    expect(state.tabs[0].back).toEqual([]);
    state = navigateTab(state, "n", book("b", "epub"));
    expect(state.tabs[0].fileHash).toBe("b");
    expect(state.tabs[0].isResolved).toBe(false);
    state = goBack(state, "n");
    expect(state.tabs[0].fileHash).toBe("a");
    expect(state.tabs[0].forward.map((entry) => entry.fileHash)).toEqual(["b"]);
    state = goForward(state, "n");
    expect(state.tabs[0].fileHash).toBe("b");
    expect(goForward(state, "n")).toBe(state);
  });

  it("evicts buffers of hidden tabs but keeps both split panes", () => {
    const buffer = new ArrayBuffer(4);
    let state = ["a", "b", "c", "d"].reduce(
      (current, id) => insertTab(current, createTab(book(id, "epub"), { id, buffer })),
      EMPTY_TABS_STATE,
    );
    state = createSplit(state, "a", "b", "right");
    state = evictBuffers(state, 2);
    expect(state.tabs.filter((tab) => tab.buffer).map((tab) => tab.id).sort()).toEqual(["a", "b"]);
  });

  it("marks evicted EPUB tabs unresolved so they reload when focused again", () => {
    const buffer = new ArrayBuffer(4);
    let state = ["a", "b", "c"].reduce(
      (current, id) => insertTab(current, createTab(book(id, "epub"), { id, buffer })),
      EMPTY_TABS_STATE,
    );
    state = evictBuffers(state, 1);
    const evicted = state.tabs.filter((tab) => !tab.buffer);
    expect(evicted.length).toBeGreaterThan(0);
    expect(evicted.every((tab) => tab.isResolved === false)).toBe(true);
  });

  it("closeOtherTabs and unsplitTab", () => {
    let state = createSplit(stateWith("a", "b", "c"), "a", "b", "right");
    expect(unsplitTab(state, "a").splits).toEqual([]);
    state = closeOtherTabs(state, "c");
    expect(order(state)).toEqual(["c"]);
    expect(state.splits).toEqual([]);
  });
});

describe("tabsStorage", () => {
  it("migrates v1 arrays and objects", () => {
    const v1 = JSON.stringify({
      activeTabId: "t2",
      tabs: [
        { id: "t1", fileHash: "h1", fileName: "One.pdf", fileType: "pdf", position: 0, source: "library" },
        { id: "t2", fileHash: "h2", fileName: "Two.epub", fileType: "epub", position: 1, source: "local" },
        { id: "bad", fileName: "Broken", fileType: "pdf" },
      ],
    });
    const state = parseStoredTabs(v1);
    expect(order(state)).toEqual(["t1", "t2"]);
    expect(state.activeTabId).toBe("t2");
    expect(state.tabs.every((tab) => tab.kind === "book" && !tab.isResolved)).toBe(true);

    const legacyArray = JSON.stringify([{ id: "x", fileHash: "h", fileName: "X.pdf", fileType: "pdf", isActive: true }]);
    expect(parseStoredTabs(legacyArray).activeTabId).toBe("x");
  });

  it("round-trips v2 with splits, history and web tabs", () => {
    let state = stateWith("a", "b");
    state = insertTab(state, createTab({ kind: "web", fileHash: "web:https://x.org", fileName: "X", fileType: "pdf", source: "local", url: "https://x.org" }, { id: "w" }));
    state = createSplit(state, "a", "w", "right");
    state = navigateTab(state, "b", book("c"));
    const restored = parseStoredTabs(serializeTabs(state));
    expect(order(restored)).toEqual(order(state));
    expect(restored.splits).toEqual(state.splits);
    expect(restored.tabs.find((tab) => tab.id === "b")?.back.map((entry) => entry.fileHash)).toEqual(["b"]);
    expect(restored.tabs.find((tab) => tab.id === "w")?.url).toBe("https://x.org");
  });

  it("drops invalid splits and survives garbage", () => {
    expect(parseStoredTabs("{not json").tabs).toEqual([]);
    const stored = JSON.stringify({ version: 2, tabs: [{ id: "a", fileHash: "h", fileName: "A.pdf", fileType: "pdf" }], activeTabId: "a", splits: [{ leftId: "a", rightId: "missing", ratio: 0.5 }] });
    expect(parseStoredTabs(stored).splits).toEqual([]);
  });
});

function activate(state: TabsState, id: string): TabsState {
  return dropTabOnZone(state, id, "center");
}

describe("notebook tab", () => {
  it("is a single tab whatever its title", () => {
    const notes = createTab(NOTES_LOCATION);
    const state = insertTab(insertTab(EMPTY_TABS_STATE, createTab(book("a"))), notes);
    expect(isSameLocation(notes, { ...NOTES_LOCATION, fileName: "Caderno" })).toBe(true);
    expect(findTabByLocation(state, NOTES_LOCATION)?.id).toBe(notes.id);
    expect(notes.isResolved).toBe(true);
  });

  it("survives a restart next to its reader", () => {
    const reader = createTab(book("a"));
    const notes = createTab(NOTES_LOCATION);
    const state = createSplit(insertTab(insertTab(EMPTY_TABS_STATE, reader), notes), reader.id, notes.id, "right");
    const restored = parseStoredTabs(serializeTabs(state));
    expect(restored.tabs.map((tab) => tab.kind)).toEqual(["book", "notes"]);
    expect(restored.splits).toEqual([{ leftId: reader.id, rightId: notes.id, ratio: 0.5 }]);
  });
});

describe("swapping split sides", () => {
  it("swaps when a split tab is dropped on its partner, keeping the pair adjacent", () => {
    const a = createTab(book("a"));
    const b = createTab(book("b"));
    const c = createTab(book("c"));
    const split = createSplit(insertTab(insertTab(insertTab(EMPTY_TABS_STATE, a), b), c), a.id, c.id, "right", 0.3);
    const swapped = reorderTabs(split, a.id, c.id);
    expect(swapped.splits[0]).toMatchObject({ leftId: c.id, rightId: a.id });
    expect(swapped.splits[0]!.ratio).toBeCloseTo(0.7);
    expect(swapped.tabs.map((tab) => tab.id)).toEqual([c.id, a.id, b.id]);
    expect(getVisibleTabIds(swapped)).toEqual([c.id, a.id]);
    const back = swapSplitSides(swapped, a.id).splits[0]!;
    expect(back).toMatchObject({ leftId: a.id, rightId: c.id });
    expect(back.ratio).toBeCloseTo(0.3);
  });

  it("follows navigations inside a live page without a history entry", () => {
    const web = createTab(webLocation("https://d2l.ai/index.html", "D2L"), { id: "w" });
    const state = insertTab(stateWith("a"), web);
    const next = followWebNavigation(state, "w", "https://d2l.ai/chapter_preliminaries/index.html", "Preliminaries");
    const tab = next.tabs.find((candidate) => candidate.id === "w")!;
    expect(tab).toMatchObject({ url: "https://d2l.ai/chapter_preliminaries/index.html", fileName: "Preliminaries", back: [], forward: [] });
    expect(tab.fileHash).toBe("web:https://d2l.ai/chapter_preliminaries/index.html");
    expect(followWebNavigation(next, "w", "https://d2l.ai/chapter_preliminaries/index.html")).toBe(next);
    // Book tabs are never touched.
    expect(followWebNavigation(next, "a", "https://evil.example/")).toBe(next);
  });
});

describe("tabs from the last session", () => {
  it("do not look busy before someone opens them", () => {
    const first = createTab(book("a"));
    const second = createTab(book("b"));
    const state = insertTab(insertTab(EMPTY_TABS_STATE, first), second);
    const restored = parseStoredTabs(serializeTabs(state));
    expect(restored.tabs.map((tab) => tab.isLoading)).toEqual([false, false]);
  });
});
