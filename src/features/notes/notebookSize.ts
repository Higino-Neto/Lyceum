const KEY = "lyceum:notebook-share";
/** Share of the width the Caderno takes beside a reader, unless resized. */
const DEFAULT_SHARE = 0.32;
/** Dragged narrower than this, the Caderno closes. */
export const NOTEBOOK_CLOSE_SHARE = 0.12;

export function loadNotebookShare(): number {
  try {
    const stored = Number(localStorage.getItem(KEY));
    return stored >= 0.2 && stored <= 0.8 ? stored : DEFAULT_SHARE;
  } catch {
    return DEFAULT_SHARE;
  }
}

export function saveNotebookShare(share: number): void {
  try {
    localStorage.setItem(KEY, String(Math.min(0.8, Math.max(0.2, share))));
  } catch {
    // Lasts until the Caderno is closed.
  }
}
