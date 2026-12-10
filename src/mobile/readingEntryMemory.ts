/**
 * Small per-book memory for the manual reading form: the category last used
 * and the page where the last entry ended (suggested as the next start page).
 * Nothing here is inferred from reading; it only repeats what the user typed.
 */
const KEY = "lyceum-mobile-reading-entry-memory";

interface Memory { categoryId?: string; endPage?: number }

export function bookKey(title: string) {
  return title.trim().toLocaleLowerCase();
}

function readAll(storage: Pick<Storage, "getItem"> = localStorage): Record<string, Memory> {
  try {
    const parsed = JSON.parse(storage.getItem(KEY) || "{}") as unknown;
    return parsed && typeof parsed === "object" ? parsed as Record<string, Memory> : {};
  } catch {
    return {};
  }
}

export function rememberedCategory(key: string, storage?: Pick<Storage, "getItem">) {
  return readAll(storage)[key]?.categoryId || "";
}

export function suggestedStartPage(key: string, storage?: Pick<Storage, "getItem">) {
  const page = readAll(storage)[key]?.endPage;
  return page && page > 0 ? String(page) : undefined;
}

export function rememberEntry(key: string, memory: Memory, storage: Pick<Storage, "getItem" | "setItem"> = localStorage) {
  const all = readAll(storage);
  const previous = all[key] ?? {};
  all[key] = { categoryId: memory.categoryId || previous.categoryId, endPage: memory.endPage ?? previous.endPage };
  storage.setItem(KEY, JSON.stringify(all));
}

/** Failures that mean "could not reach the server" (the entry is queued instead). */
export function isNetworkFailure(error: unknown) {
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error ?? "");
  return /failed to fetch|networkerror|network request|load failed|timeout|timed out|unable to resolve|err_internet/i.test(text);
}
