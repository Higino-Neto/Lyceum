import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { VocabularyDictionary, WordBrief } from "../../core/dictionary-packs/brief";
import type { VocabularyWord } from "./vocabulary";

const AT_ONCE = 80;
/** Kept while the app is open: a word means the same tomorrow. */
const known = new Map<string, WordBrief | null>();
const keyOf = (target: string, word: VocabularyWord) => `${target}|${word.id}`;

/**
 * What the words mean in the language of the app, from the dictionaries on this
 * computer, and which of those are missing. The words come first; their
 * meanings follow a few at a time, in the order the words are shown.
 */
export function useBriefs(words: VocabularyWord[], languages: string[], target: string) {
  const [, redraw] = useState(0);
  const [dictionaries, setDictionaries] = useState<VocabularyDictionary[]>([]);
  const [progress, setProgress] = useState<Record<string, number>>({});
  const [installs, setInstalls] = useState(0);
  const langs = languages.join();

  useEffect(() => {
    let current = true;
    void window.api?.dictionaryVocabulary?.(langs ? langs.split(",") : [], target)
      .then((found) => { if (current) setDictionaries(found); })
      .catch((error: unknown) => console.error("[vocabulary] dictionaries:", error));
    return () => { current = false; };
  }, [installs, langs, target]);

  useEffect(() => {
    let current = true;
    const missing = words.filter((word) => !known.has(keyOf(target, word)));
    void (async () => {
      for (let at = 0; at < missing.length && current; at += AT_ONCE) {
        const some = missing.slice(at, at + AT_ONCE);
        const found = await window.api.dictionaryBriefs(some.map(({ label, language, lookups }) => ({ word: lookups[0]!.form, lemma: label, lang: language })), target);
        some.forEach((word, index) => known.set(keyOf(target, word), found[index] ?? null));
        if (current) redraw((count) => count + 1);
      }
    })().catch((error: unknown) => console.error("[vocabulary] meanings:", error));
    return () => { current = false; };
  }, [installs, target, words]);

  useEffect(() => window.api?.onDictionaryDownloadProgress?.(({ dictId, progress: percent }) => {
    setProgress((all) => (dictId in all ? { ...all, [dictId]: Math.round(percent) } : all));
  }), []);

  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  const install = useCallback(async (id: string): Promise<boolean> => {
    setProgress((all) => ({ ...all, [id]: 0 }));
    try {
      const result = await window.api.dictionaryDownload(id) as { success: boolean };
      if (!result.success) return false;
      known.clear();
      if (alive.current) setInstalls((count) => count + 1);
      return true;
    } finally {
      if (alive.current) setProgress(({ [id]: _done, ...rest }) => rest);
    }
  }, []);

  const missing = useMemo(() => dictionaries.filter(({ installed }) => !installed), [dictionaries]);
  const briefOf = (word: VocabularyWord) => known.get(keyOf(target, word)) ?? null;
  return { briefOf, missing, progress, install };
}
