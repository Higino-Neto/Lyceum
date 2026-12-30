import AdmZip from "adm-zip";


export function stripHtml(html: string): string {
  return html
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#\d+;/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeWord(word: string): string | null {
  const normalized = word.toLowerCase().replace(/[^a-zàáâãäåæçèéêëìíîïðñòóôõöøùúûüýþÿ\s-]/g, "");
  if (normalized.length < 1) return null;
  return normalized;
}

export function extractVocabularyFromEpub(filePath: string): { word: string; count: number }[] {
  const zip = new AdmZip(filePath);
  const entries = zip.getEntries();

  const textParts: string[] = [];
  const htmlEntries = entries.filter((entry) => {
    const name = entry.entryName.toLowerCase();
    return name.endsWith(".html") || name.endsWith(".xhtml") || name.endsWith(".htm");
  });

  for (const entry of htmlEntries) {
    try {
      const html = entry.getData().toString("utf8");
      const text = stripHtml(html);
      if (text.length > 0) {
        textParts.push(text);
      }
    } catch (e) {
      console.error("[Vocabulary] Error reading entry:", entry.entryName, e);
    }
  }

  const fullText = textParts.join(" ");
  const wordCounts = new Map<string, number>();

  for (const word of fullText.split(/\s+/)) {
    const normalized = normalizeWord(word);
    if (normalized) {
      wordCounts.set(normalized, (wordCounts.get(normalized) || 0) + 1);
    }
  }

  return Array.from(wordCounts.entries())
    .map(([word, count]) => ({ word, count }))
    .sort((a, b) => b.count - a.count);
}
