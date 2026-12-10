import { describe, expect, it } from "vitest";
import { backAction, currentRoute, initialRouterState, rootTab, routerReducer, type RouterState } from "../../mobile/navigation/router";
import { closeTopLayer, layerCount, pushLayer } from "../../mobile/navigation/layers";

describe("mobile router", () => {
  it("pushes and pops screens over the tabs", () => {
    let state = initialRouterState();
    state = routerReducer(state, { type: "push", route: { name: "profile" } });
    expect(currentRoute(state)).toEqual({ name: "profile" });
    state = routerReducer(state, { type: "pop" });
    expect(currentRoute(state)).toEqual({ name: "tabs", tab: "home" });
    expect(routerReducer(state, { type: "pop" })).toBe(state);
  });

  it("does not stack the same screen or several readers", () => {
    let state: RouterState = initialRouterState("library");
    state = routerReducer(state, { type: "push", route: { name: "reader", bookId: "a", mode: "reader" } });
    state = routerReducer(state, { type: "push", route: { name: "reader", bookId: "a", mode: "reader" } });
    expect(state.stack).toHaveLength(2);
    state = routerReducer(state, { type: "push", route: { name: "reader", bookId: "b", mode: "learning" } });
    expect(state.stack).toHaveLength(2);
    expect(currentRoute(state)).toMatchObject({ bookId: "b" });
  });

  it("switching tabs clears pushed screens", () => {
    let state = routerReducer(initialRouterState(), { type: "push", route: { name: "profile" } });
    state = routerReducer(state, { type: "tab", tab: "progress" });
    expect(state.stack).toEqual([{ name: "tabs", tab: "progress" }]);
    expect(rootTab(state)).toBe("progress");
  });

  it("back pops, then returns home, then exits", () => {
    let state = routerReducer(initialRouterState("library"), { type: "push", route: { name: "book", bookId: "x" } });
    let action = backAction(state);
    expect(action).toEqual({ type: "pop" });
    state = routerReducer(state, action!);
    action = backAction(state);
    expect(action).toEqual({ type: "tab", tab: "home" });
    state = routerReducer(state, action!);
    expect(backAction(state)).toBeNull();
  });

  it("onboarding as root resets to home on back", () => {
    const state = routerReducer(initialRouterState(), { type: "reset", route: { name: "onboarding" } });
    expect(backAction(state)).toEqual({ type: "reset" });
  });
});

describe("back-closable layers", () => {
  it("closes the most recent layer first", () => {
    const closed: string[] = [];
    const removeA = pushLayer(() => closed.push("a"));
    pushLayer(() => closed.push("b"));
    expect(layerCount()).toBe(2);
    expect(closeTopLayer()).toBe(true);
    expect(closed).toEqual(["b"]);
    removeA();
    expect(closeTopLayer()).toBe(false);
  });
});
