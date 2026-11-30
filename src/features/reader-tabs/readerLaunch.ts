import type { NavigateFunction } from "react-router-dom";
/** The part of /reading's launch state this module handles. */
interface LaunchWithBuffer {
  fileBuffer?: ArrayBuffer;
  navigationId?: string;
}

/**
 * Book bytes handed to /reading, keyed by navigation id. Route state goes
 * through `history.pushState`, which structured-clones it into the session
 * history: a 60 MB EPUB buffer there costs over a second per navigation and
 * stays in memory for every history entry. Only the key travels in the state.
 */
const launchBuffers = new Map<string, ArrayBuffer>();

/** Route state for /reading without the buffer (stashed by navigation id). */
export function readerRouteState<T extends LaunchWithBuffer>(launch: T): Omit<T, "fileBuffer"> & { navigationId: string } {
  const { fileBuffer, ...state } = launch;
  const navigationId = state.navigationId ?? crypto.randomUUID();
  if (fileBuffer) launchBuffers.set(navigationId, fileBuffer);
  return { ...state, navigationId };
}

export function navigateToReader<T extends LaunchWithBuffer>(navigate: NavigateFunction, launch: T) {
  navigate("/reading", { state: readerRouteState(launch) });
}

/** The route state with its stashed buffer restored (if still pending). */
export function withLaunchBuffer<T extends LaunchWithBuffer>(state: T | null): T | null {
  if (!state?.navigationId) return state;
  const fileBuffer = launchBuffers.get(state.navigationId);
  return fileBuffer ? { ...state, fileBuffer } : state;
}

/** Drops a consumed launch's buffer; the tab keeps its own reference. */
export function releaseLaunchBuffer(navigationId: string | undefined) {
  if (navigationId) launchBuffers.delete(navigationId);
}
