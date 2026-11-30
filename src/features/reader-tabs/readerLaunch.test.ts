import { describe, expect, it } from "vitest";
import { readerRouteState, releaseLaunchBuffer, withLaunchBuffer } from "./readerLaunch";

describe("reader launch buffers", () => {
  it("keeps the book bytes out of the route state and restores them by navigation id", () => {
    const buffer = new ArrayBuffer(8);
    const state = readerRouteState({ fileHash: "abc", fileType: "epub", fileBuffer: buffer });

    expect("fileBuffer" in state).toBe(false);
    expect(state.navigationId).toBeTruthy();
    expect(withLaunchBuffer<{ fileBuffer?: ArrayBuffer; navigationId?: string }>(state)?.fileBuffer).toBe(buffer);

    releaseLaunchBuffer(state.navigationId);
    expect(withLaunchBuffer<{ fileBuffer?: ArrayBuffer; navigationId?: string }>(state)?.fileBuffer).toBeUndefined();
  });

  it("keeps an existing navigation id and passes buffer-less launches through", () => {
    const state = readerRouteState({ fileHash: "abc", navigationId: "nav-1" });
    expect(state).toEqual({ fileHash: "abc", navigationId: "nav-1" });
    expect(withLaunchBuffer(null)).toBeNull();
  });
});
