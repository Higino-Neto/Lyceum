const DUE_KEY = "lyceum-mobile-due-reviews";

/** Cached count of vocabulary reviews due, written by the Learn tab, read by Home (no database work at start-up). */
export function readDueReviewCount() {
  const value = Number(localStorage.getItem(DUE_KEY));
  return Number.isFinite(value) && value > 0 ? value : 0;
}

export function writeDueReviewCount(count: number) {
  localStorage.setItem(DUE_KEY, String(Math.max(0, count)));
}
