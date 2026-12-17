import { describe, expect, it } from "vitest";
import { readingShortcutFor, zoomActionFor, type ReaderKeyInput } from "./reader-input";

const key = (value: string, modifiers: Partial<ReaderKeyInput> = {}): ReaderKeyInput => ({
  type: "keyDown", key: value, control: false, meta: false, alt: false, shift: false, ...modifiers,
});

describe("reader input", () => {
  it("recognizes zoom keys", () => {
    expect(zoomActionFor(key("=", { control: true }))).toEqual({ kind: "zoom", action: "in" });
    expect(zoomActionFor(key("+", { meta: true }))).toEqual({ kind: "zoom", action: "in" });
    expect(zoomActionFor(key("-", { control: true }))).toEqual({ kind: "zoom", action: "out" });
    expect(zoomActionFor(key("0", { control: true }))).toEqual({ kind: "zoom", action: "reset" });
    expect(zoomActionFor(key("0", { control: true, shift: true }))).toBeNull();
    expect(zoomActionFor(key("=", { control: true, alt: true }))).toBeNull();
    expect(zoomActionFor(key("=", { control: true, type: "keyUp" }))).toBeNull();
  });

  it("forwards tab, history and focus shortcuts", () => {
    expect(readingShortcutFor(key("w", { control: true }), false)).toEqual({ kind: "shortcut", payload: { key: "w", shift: false } });
    expect(readingShortcutFor(key("N", { control: true, shift: true }), false)).toEqual({ kind: "shortcut", payload: { key: "n", shift: true } });
    expect(readingShortcutFor(key("ArrowLeft", { alt: true }), false)).toEqual({ kind: "shortcut", payload: { key: "arrowleft", alt: true } });
    expect(readingShortcutFor(key("2", { alt: true }), false)).toEqual({ kind: "shortcut", payload: { key: "2", alt: true } });
    expect(readingShortcutFor(key("2", { control: true }), false)).toEqual({ kind: "shortcut", payload: { key: "2", shift: false } });
    expect(readingShortcutFor(key("F11"), false)).toEqual({ kind: "shortcut", payload: { key: "f11", shift: false } });
    expect(readingShortcutFor(key("Escape"), true)?.kind).toBe("shortcut");
    expect(readingShortcutFor(key("Escape"), false)).toBeNull();
    expect(readingShortcutFor(key("c", { control: true }), false)).toBeNull();
    expect(readingShortcutFor(key("a"), false)).toBeNull();
  });
});
