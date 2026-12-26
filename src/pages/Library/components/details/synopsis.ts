/** Text of a synopsis; files often keep it as HTML. */
export function synopsisText(description: string | null | undefined): string {
  const source = description?.trim() ?? "";
  if (!/<[a-z/][^>]*>|&[a-z#\d]+;/i.test(source)) return source;
  const lines = source.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(?:p|div|li|h\d)>/gi, "\n\n");
  const text = new DOMParser().parseFromString(lines, "text/html").body.textContent ?? "";
  return text.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}
