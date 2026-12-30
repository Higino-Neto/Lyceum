import type { Translate } from "../i18n";

export type NavigationRouteId =
  | "dashboard"
  | "library"
  | "reader"
  | "notes"
  | "conversion"
  | "pdfBuilder";

export interface NavigationRoute {
  id: NavigationRouteId;
  /** Translation key of the route label, resolved with `getRouteLabel`. */
  labelKey: `navigation:routes.${NavigationRouteId}`;
  path: string | null;
}

export interface NavigationFeatureSettings {
  betaFeatures: { pdfBuilder: boolean };
}

export const NAVIGATION_ROUTES: NavigationRoute[] = [
  { id: "dashboard", labelKey: "navigation:routes.dashboard", path: "/" },
  { id: "library", labelKey: "navigation:routes.library", path: "/library" },
  { id: "reader", labelKey: "navigation:routes.reader", path: "/reading" },
  { id: "notes", labelKey: "navigation:routes.notes", path: "/notes" },
  { id: "conversion", labelKey: "navigation:routes.conversion", path: null },
  { id: "pdfBuilder", labelKey: "navigation:routes.pdfBuilder", path: "/pdf-builder" },
];

/** Translates a route (or route id) into its localized label. */
export function getRouteLabel(
  route: NavigationRoute | NavigationRouteId,
  t: Translate,
): string {
  const labelKey = typeof route === "string" ? (`navigation:routes.${route}` as const) : route.labelKey;
  return t(labelKey);
}

export function getEnabledNavigationRoutes(
  settings: NavigationFeatureSettings,
): NavigationRoute[] {
  return NAVIGATION_ROUTES.filter((route) => {
    if (route.id === "pdfBuilder") return settings.betaFeatures.pdfBuilder;
    return true;
  });
}

export function getDefaultHotkeyBindings(
  settings: NavigationFeatureSettings,
): Partial<Record<NavigationRouteId, string>> {
  return Object.fromEntries(
    getEnabledNavigationRoutes(settings).map((route, index) => [route.id, String(index + 1)]),
  );
}
