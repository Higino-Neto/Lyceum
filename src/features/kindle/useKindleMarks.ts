import { useCallback, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { useAuth } from "../../contexts/AuthContext";
import { useTranslation } from "../../i18n";
import type { KnowledgeState, LearningAnnotation } from "../../core/language-learning";
import { createDesktopLearningClient, LOCAL_USER_ID } from "../language-learning/learningClient";
import { useBetaFeature } from "../feature-flags/betaFeatures";
import { BOOK_WORD, saveKindleWords } from "./kindleMarks";

const WORDS_KEY = ["book-words"] as const;
const NO_WORDS: BookWord[] = [];

export interface BookWord {
  id: string;
  bookKey: string;
  bookTitle: string;
  word: string;
  key: string;
  language: string;
  sentence: string;
  state: KnowledgeState;
}

function wordOf({ id, documentId, chapterId, note, targetId, quote }: LearningAnnotation): Omit<BookWord, "state"> {
  const cut = targetId.indexOf(":");
  return { id, bookKey: documentId, bookTitle: chapterId, word: note, language: targetId.slice(0, cut), key: targetId.slice(cut + 1), sentence: quote };
}

/** The words looked up on a Kindle, by book, and what brings them and the passages. A beta: off, there is nothing to show. */
export function useKindleMarks() {
  const { t } = useTranslation();
  const enabled = useBetaFeature("kindleMarks");
  const { user } = useAuth();
  const userId = user?.id ?? LOCAL_USER_ID;
  const client = useMemo(() => createDesktopLearningClient(userId), [userId]);
  const queryClient = useQueryClient();
  const [bringing, setBringing] = useState(false);

  const { data } = useQuery({
    queryKey: [...WORDS_KEY, userId],
    enabled: enabled && Boolean(window.api?.languageLearningListAnnotations),
    queryFn: async (): Promise<BookWord[]> => {
      const found = (await client.listAnnotations()).filter(({ category }) => category === BOOK_WORD)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(wordOf);
      const languages = [...new Set(found.map(({ language }) => language))].filter((language) => language !== "und");
      const states = new Map(await Promise.all(languages.map(async (language) => [language, (await client.loadKnowledge(language)).lemmas] as const)));
      return found.map((word) => ({ ...word, state: states.get(word.language)?.[word.key]?.state ?? "unknown" }));
    },
  });

  const words = enabled && data ? data : NO_WORDS;

  const bring = useCallback(async () => {
    setBringing(true);
    try {
      const result = await window.api.notes.importKindle();
      if (result.success === false) throw new Error(result.error);
      if (!result.payload) return;
      const newWords = await saveKindleWords(client, result.payload.words);
      await queryClient.invalidateQueries({ queryKey: WORDS_KEY });
      const { added } = result.payload;
      toast.success(added + newWords > 0 ? t("notes:kindle.done", { passages: added, words: newWords }) : t("notes:kindle.nothing"));
    } catch (error) {
      console.error("[kindle] marks:", error);
      toast.error(t("notes:kindle.failed"));
    } finally {
      setBringing(false);
    }
  }, [client, queryClient, t]);

  const setKnown = useCallback(async ({ language, key, word, state }: BookWord) => {
    await client.setLemmaState({ language, key, label: word, state: state === "known" ? "learning" : "known" });
    await queryClient.invalidateQueries({ queryKey: WORDS_KEY });
  }, [client, queryClient]);

  return { enabled, words, bringing, bring, setKnown };
}
