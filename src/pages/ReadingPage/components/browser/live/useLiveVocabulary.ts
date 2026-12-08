import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import { createReviewItem, lemmaState, type KnowledgeState } from "../../../../../core/language-learning";
import { createDesktopLearningClient } from "../../../../../features/language-learning/learningClient";
import type { LiveWordTarget } from "../../../../../features/reader-tabs/web/liveWord";
import { useTranslation } from "../../../../../i18n";
import { useLearningUserId } from "../../lyceum-reader/useLearningSession";

/**
 * Knowledge state of a word selected in a live page, read from and written to
 * the same per-language vocabulary as every other reader (SQLite through the
 * learning client). Saving is optimistic and reverted, with a message, if the
 * write fails, so the reader always knows whether the word was kept.
 */
export function useLiveVocabulary(target: LiveWordTarget | null, sentence: string) {
  const { t } = useTranslation();
  const userId = useLearningUserId();
  const client = useMemo(() => createDesktopLearningClient(userId), [userId]);
  const [state, setState] = useState<KnowledgeState | null>(null);
  const [saving, setSaving] = useState(false);
  const recorded = useRef(new Set<string>());
  const canSave = Boolean(target && target.kind === "word" && target.language !== "und" && window.api?.languageLearningSetLemmaState);

  useEffect(() => {
    setState(null);
    if (!target || !canSave) return;
    let cancelled = false;
    client.loadKnowledge(target.language)
      .then((snapshot) => {
        if (!cancelled) setState(lemmaState(snapshot, target.key));
      })
      .catch(() => {
        if (!cancelled) setState("unknown");
      });
    const lookupKey = `${target.language}:${target.key}`;
    if (!recorded.current.has(lookupKey)) {
      recorded.current.add(lookupKey);
      client.recordLookup(target.language, target.key, target.lemma).catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, [canSave, client, target]);

  const setKnowledge = useCallback(async (next: KnowledgeState, translation?: string | null) => {
    if (!target || !canSave) return;
    const previous = state;
    setState(next);
    setSaving(true);
    try {
      await client.setLemmaState({ language: target.language, key: target.key, label: target.lemma, state: next });
      // "Learning" words are the review queue, as in the learning reader.
      if (next === "learning") {
        const items = await client.listReviewItems(target.language);
        if (!items.some((item) => item.key === target.key)) {
          await client.upsertReviewItem(createReviewItem({
            language: target.language,
            key: target.key,
            itemType: "lexeme",
            label: target.lemma,
            translation: translation ?? null,
            context: sentence || null,
            contextForm: target.form,
          }));
        }
      }
      toast.success(t("tabs:web.live.lookup.saved"), { id: "live-vocabulary" });
    } catch {
      setState(previous);
      toast.error(t("tabs:web.live.lookup.saveFailed"), { id: "live-vocabulary" });
    } finally {
      setSaving(false);
    }
  }, [canSave, client, sentence, state, t, target]);

  return { state, saving, canSave, setKnowledge };
}
