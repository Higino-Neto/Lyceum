/**
 * Lists kept in one text field. Tags are split on commas unless the text has a
 * semicolon: then only semicolons split, so a tag may contain a comma
 * ("Short stories, French; Classics").
 */
const tidy = (values: readonly string[]) => {
  const seen = new Set<string>();
  return values.map((value) => value.replace(/\s+/g, " ").trim()).filter((value) => {
    const key = value.toLowerCase();
    if (!value || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

export function splitTags(value: string | null | undefined): string[] {
  const text = value ?? "";
  return tidy(text.split(text.includes(";") ? ";" : ","));
}

export function joinTags(values: readonly string[]): string {
  const tags = tidy(values.map((value) => value.replace(/;/g, ",")));
  if (!tags.some((tag) => tag.includes(","))) return tags.join(", ");
  return tags.length === 1 ? `${tags[0]};` : tags.join("; ");
}

export function splitPeople(value: string | null | undefined): string[] {
  return tidy((value ?? "").split(/\s*(?:&|;)\s*/));
}

export function joinPeople(values: readonly string[]): string {
  return tidy(values).join(" & ");
}
