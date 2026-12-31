import { useCallback, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { useAuth } from "../../contexts/AuthContext";
import { useTranslation } from "../../i18n";
import { createDesktopLearningClient, LOCAL_USER_ID } from "../language-learning/learningClient";
import { useBetaFeature } from "../feature-flags/betaFeatures";
import { byLastLookup, vocabularyOf, type VocabularyWord } from "./vocabulary";

const WORDS_KEY = ["book-words"] as const;
const NO_WORDS: VocabularyWord[] = [];

/** A lookup, with the word it is of: the list of a book. */
export interface BookWord {
  id: string;
  bookKey: string;
  bookTitle: string;
  word: string;
  language: string;
  sentence: string;
  mastered: boolean;
  of: VocabularyWord;
}

/** The words looked up on a Kindle, and what brings them and the passages. A beta: off, there is nothing to show. */
export function useKindleMarks() {
  const { t } = useTranslation();
  const marks = useBetaFeature("kindleMarks");
  const wall = useBetaFeature("notesWall");
  const enabled = marks || wall;
  const { user, isLoading } = useAuth();
  const userId = user?.id ?? LOCAL_USER_ID;
  const client = useMemo(() => createDesktopLearningClient(userId), [userId]);
  const queryClient = useQueryClient();
  const queryKey = useMemo(() => [...WORDS_KEY, userId], [userId]);
  const [bringing, setBringing] = useState(false);

  const { data } = useQuery({
    queryKey,
    enabled: enabled && !isLoading && Boolean(window.api?.languageLearningListAnnotations),
    queryFn: async (): Promise<VocabularyWord[]> => {
      const annotations = await client.listAnnotations();
      const languages = [...new Set(vocabularyOf(annotations, new Map()).map(({ language }) => language))];
      const states = new Map(await Promise.all(languages.map(async (language) => [language, (await client.loadKnowledge(language)).lemmas] as const)));
      return byLastLookup(vocabularyOf(annotations, states), "newest");
    },
  });

  const vocabulary = enabled && data ? data : NO_WORDS;
  const words = useMemo((): BookWord[] => vocabulary.flatMap((of) => of.lookups.map(({ id, bookKey, bookTitle, form, sentence, at }) => ({
    at, id, bookKey, bookTitle, word: form, language: of.language, sentence, mastered: of.mastered, of,
  }))).sort((a, b) => b.at.localeCompare(a.at)), [vocabulary]);

  const bring = useCallback(async () => {
    setBringing(true);
    try {
      const result = await window.api.notes.importKindle();
      if (result.success === false) throw new Error(result.error);
      if (!result.payload) return;
      const newWords = await client.saveLookups(result.payload.words);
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

  /** Shown at once; what was being read before must not put the old one back. */
  const change = useCallback(async (id: string, next: Partial<VocabularyWord>, save: () => Promise<unknown>) => {
    await queryClient.cancelQueries({ queryKey });
    queryClient.setQueryData<VocabularyWord[]>(queryKey, (all) => all?.map((word) => (word.id === id ? { ...word, ...next } : word)));
    try {
      await save();
    } finally {
      await queryClient.invalidateQueries({ queryKey });
    }
  }, [queryClient, queryKey]);

  const setMastered = useCallback(({ id, language, key, label }: VocabularyWord, mastered: boolean) =>
    change(id, { mastered }, () => client.setLemmaState({ language, key, label, state: mastered ? "known" : "learning" })), [change, client]);

  const setTranslation = useCallback(({ id, language, key, label }: VocabularyWord, text: string) => {
    const translation = text.trim() || null;
    return change(id, { translation }, () => client.setTranslation(language, key, label, translation));
  }, [change, client]);

  return { enabled, ready: Boolean(data) || !enabled, words, vocabulary, bringing: bringing || isLoading, bring, setMastered, setTranslation };
}
