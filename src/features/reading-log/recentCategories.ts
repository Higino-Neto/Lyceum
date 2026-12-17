const KEY = "reading_recent_categories";
const LIMIT = 4;

export function recentCategoryIds(): string[] {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export function rememberCategory(id: string) {
  localStorage.setItem(KEY, JSON.stringify([id, ...recentCategoryIds().filter((item) => item !== id)].slice(0, LIMIT)));
}
