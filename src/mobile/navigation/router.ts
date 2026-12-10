/**
 * Stack navigation for the mobile app. The bottom tabs are the root; screens
 * such as the reader, profile or a book page are pushed on top. Pure logic,
 * so it is unit tested without a DOM.
 */
export type MobileTabId = "home" | "library" | "learn" | "progress";

export type MobileRoute =
  | { name: "tabs"; tab: MobileTabId }
  | { name: "reader"; bookId: string; mode: "reader" | "learning" }
  | { name: "profile" }
  | { name: "book"; bookId: string }
  | { name: "sources" }
  | { name: "onboarding" };

export interface RouterState {
  stack: MobileRoute[];
}

export const initialRouterState = (tab: MobileTabId = "home"): RouterState => ({ stack: [{ name: "tabs", tab }] });

export type RouterAction =
  | { type: "push"; route: MobileRoute }
  | { type: "replace"; route: MobileRoute }
  | { type: "pop" }
  | { type: "tab"; tab: MobileTabId }
  | { type: "reset"; route?: MobileRoute };

function sameRoute(a: MobileRoute, b: MobileRoute) {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function routerReducer(state: RouterState, action: RouterAction): RouterState {
  switch (action.type) {
    case "push": {
      const top = state.stack[state.stack.length - 1];
      if (top && sameRoute(top, action.route)) return state;
      // Opening another book replaces the current reader instead of stacking readers.
      if (top?.name === "reader" && action.route.name === "reader") return { stack: [...state.stack.slice(0, -1), action.route] };
      return { stack: [...state.stack, action.route] };
    }
    case "replace":
      return { stack: [...state.stack.slice(0, -1), action.route] };
    case "pop":
      return state.stack.length > 1 ? { stack: state.stack.slice(0, -1) } : state;
    case "tab":
      return { stack: [{ name: "tabs", tab: action.tab }] };
    case "reset":
      return { stack: [action.route ?? { name: "tabs", tab: "home" }] };
    default:
      return state;
  }
}

export function currentRoute(state: RouterState): MobileRoute {
  return state.stack[state.stack.length - 1];
}

export function rootTab(state: RouterState): MobileTabId {
  const root = state.stack[0];
  return root?.name === "tabs" ? root.tab : "home";
}

/**
 * What the Android back button does with no overlay open: pop a pushed screen,
 * else return to Início from another tab, else leave the app (returns null).
 */
export function backAction(state: RouterState): RouterAction | null {
  if (state.stack.length > 1) return { type: "pop" };
  const root = state.stack[0];
  if (root?.name === "tabs" && root.tab !== "home") return { type: "tab", tab: "home" };
  if (root && root.name !== "tabs") return { type: "reset" };
  return null;
}
