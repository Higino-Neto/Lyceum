import { useEffect, useState } from "react";
import type { PackLookupResult } from "../../../../core/dictionary-packs";
import { installedPackLanguages, lookupDictionaryPack } from "../../../../features/language-learning/dictionaryPacks";

export type PackState =
  | { status: "loading" }
  | { status: "no-pack" }
  | { status: "done"; result: PackLookupResult | null };

const LOADING: PackState = { status: "loading" };

/** Runs a pack lookup for the clicked word; `revision` changes after a pack is installed. */
export function useDictionaryPackEntry(form: string | null, lemma: string | null, source: string, target: string, revision = 0): PackState {
  const key = JSON.stringify([form, lemma, source, target, revision]);
  const [answer, setAnswer] = useState<{ key: string; state: PackState }>({ key: "", state: { status: "loading" } });
  useEffect(() => {
    const setState = (state: PackState) => setAnswer({ key, state });
    if (!form && !lemma) {
      setState({ status: "done", result: null });
      return;
    }
    let cancelled = false;
    void (async () => {
      const installed = await installedPackLanguages();
      const base = source.toLowerCase().split(/[-_]/)[0] ?? "";
      if (!installed.has(base)) {
        if (!cancelled) setState({ status: "no-pack" });
        return;
      }
      const result = await lookupDictionaryPack(form ?? lemma ?? "", lemma, source, target).catch(() => null);
      if (!cancelled) setState({ status: "done", result });
    })();
    return () => {
      cancelled = true;
    };
  }, [key, form, lemma, source, target, revision]);
  // The previous word's entry is never handed out for the new word, not even for one render.
  return answer.key === key ? answer.state : LOADING;
}
