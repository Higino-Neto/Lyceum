import { useEffect, useRef } from "react";

/**
 * Android back gesture / browser back for the single-page mobile app.
 *
 * On Android, `MainActivity` calls `window.lyceumHandleBack()` first: a
 * cancelable `lyceum:back` event lets open layers (sheets, word cards) close
 * themselves, otherwise `onNavigateUp` runs; at the root it returns false and
 * the app goes to the background. (WebView history alone is not reliable:
 * entries pushed without a user gesture are skipped by the back action.)
 * In a browser the extra history entry gives the same behaviour.
 */
export const BACK_EVENT = "lyceum:back";
const MARKER = "lyceum-layer";

export function useBackNavigation(atRoot: boolean, onNavigateUp: () => void) {
  const navigateUp = useRef(onNavigateUp);
  navigateUp.current = onNavigateUp;
  const rootRef = useRef(atRoot);
  rootRef.current = atRoot;

  useEffect(() => {
    if (!atRoot && (window.history.state as { marker?: string } | null)?.marker !== MARKER) {
      window.history.pushState({ marker: MARKER }, "");
    }
  }, [atRoot]);

  useEffect(() => {
    const handler = () => {
      const event = new Event(BACK_EVENT, { cancelable: true });
      window.dispatchEvent(event);
      if (event.defaultPrevented) return true;
      if (rootRef.current) return false;
      navigateUp.current();
      return true;
    };
    (window as Window & { lyceumHandleBack?: () => boolean }).lyceumHandleBack = handler;
    return () => {
      const target = window as Window & { lyceumHandleBack?: () => boolean };
      if (target.lyceumHandleBack === handler) delete target.lyceumHandleBack;
    };
  }, []);

  useEffect(() => {
    const onPopState = () => {
      const event = new Event(BACK_EVENT, { cancelable: true });
      window.dispatchEvent(event);
      if (event.defaultPrevented) {
        window.history.pushState({ marker: MARKER }, "");
        return;
      }
      if (!rootRef.current) navigateUp.current();
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);
}
