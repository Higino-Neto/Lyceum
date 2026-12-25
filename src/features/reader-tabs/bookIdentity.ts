/** What this window keeps about a book, by the hash of its file. */
const MARKS_LAYER_PREFIX = "lyceum:pdf-marks-layer:";

/** Layer of the file with the marks the reader draws already, after saving over the book. */
export function loadMarksLayer(fileHash: string): string | null {
  return localStorage.getItem(MARKS_LAYER_PREFIX + fileHash);
}

/** The book was written over: place, look and the rest go on with the new file. */
export function moveBookStorage(from: string, to: string, marksLayer?: string | null): void {
  if (!from || from === to) return;
  for (const key of Object.keys(localStorage)) {
    const value = localStorage.getItem(key);
    if (value === null || (!key.includes(from) && !value.includes(from))) continue;
    // Lists of open and recent books name it inside.
    localStorage.setItem(key.replace(from, to), value.replaceAll(from, to));
    if (key.includes(from)) localStorage.removeItem(key);
  }
  if (marksLayer === undefined) return;
  // Another window may have said so already.
  if (marksLayer) localStorage.setItem(MARKS_LAYER_PREFIX + to, marksLayer);
  else localStorage.removeItem(MARKS_LAYER_PREFIX + to);
}
