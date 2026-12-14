import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Languages, X } from "lucide-react";
import Select from "../../../../../components/ui/Select";
import { GoogleTranslatePanel } from "../../../../../features/language-learning/ui/GoogleTranslatePanel";
import { LEARNING_LANGUAGES, loadLearningSettings } from "../../../../../features/language-learning/settings";
import { createDefaultTranslationService } from "../../../../../features/language-learning/translation";
import { refreshDictionaryPacks } from "../../../../../features/language-learning/dictionaryPacks";
import { isInFloatingLayer, useAnchoredPlacement, type ViewportRect } from "../../../../../features/notes/ui/floatingPosition";
import {
  guessLiveLanguage,
  loadSiteLanguage,
  resolveLiveWord,
  saveSiteLanguage,
  withDictionaryLemma,
} from "../../../../../features/reader-tabs/web/liveWord";
import { useTranslation } from "../../../../../i18n";
import { DictionaryEntryPanel } from "../../lyceum-reader/DictionaryEntryPanel";
import { useDictionaryPackEntry } from "../../lyceum-reader/useDictionaryPackEntry";
import { useTranslationLookup, type LookupState } from "../../lyceum-reader/useTranslationLookup";
import { DictionaryOfferContext, dynamicT, STATE_DOT, STATE_ORDER, stateLabelKey } from "../../lyceum-reader/uiHelpers";
import { useLiveVocabulary } from "./useLiveVocabulary";

export interface LiveSelection {
  text: string;
  sentence: string;
  context: string;
  lang: string | null;
}

interface LiveLookupCardProps {
  selection: LiveSelection;
  rect: ViewportRect;
  pageUrl: string;
  onClose: () => void;
}

function baseLanguage(code: string | undefined) {
  return (code ?? "en").toLowerCase().split("-")[0] || "en";
}

function Translation({ state }: { state: LookupState }) {
  const { t } = useTranslation();
  if (state.status === "idle") return null;
  if (state.status === "loading") return <p className="text-xs text-foreground-subtle">{t("learning:translation.loading")}</p>;
  if (state.status === "unavailable") return <p className="text-xs text-foreground-subtle">{t("learning:translation.unavailable")}</p>;
  if (state.status === "error") return <p className="text-xs text-foreground-subtle">{t("learning:translation.failed")}</p>;
  return (
    <div className="space-y-0.5">
      <p className="text-sm text-foreground">{state.result.text}</p>
      {state.result.alternatives.length > 0 && <p className="text-xs text-foreground-muted">{state.result.alternatives.join(", ")}</p>}
      <p className="text-[10px] uppercase tracking-wide text-foreground-subtle">
        {dynamicT(t, `learning:providers.${state.result.providerId}`, undefined, state.result.providerId)}
      </p>
    </div>
  );
}

/**
 * Dictionary, translation and vocabulary for a selection in a live page — the
 * same sources and the same global per-language vocabulary as the learning
 * reader. Words are filed under the lemma key the learning reader uses.
 */
export function LiveLookupCard({ selection, rect, pageUrl, onClose }: LiveLookupCardProps) {
  const { t, i18n } = useTranslation();
  const ref = useRef<HTMLDivElement | null>(null);
  const settings = useMemo(() => loadLearningSettings(baseLanguage(i18n.language)), [i18n.language]);
  const native = settings.nativeLanguage;
  const [siteLanguage, setSiteLanguage] = useState(() => loadSiteLanguage(pageUrl));
  const language = siteLanguage ?? guessLiveLanguage(selection.lang, `${selection.context} ${selection.sentence}`);
  const [revision, setRevision] = useState(0);
  const [showSentence, setShowSentence] = useState(false);
  const service = useMemo(() => createDefaultTranslationService(() => settings.onlineTranslation), [settings.onlineTranslation]);

  const engineTarget = useMemo(
    () => resolveLiveWord(selection.text, selection.sentence, selection.context, language),
    [language, selection.context, selection.sentence, selection.text],
  );
  const isWord = engineTarget.kind === "word";
  const pack = useDictionaryPackEntry(isWord ? engineTarget.form : null, isWord ? engineTarget.lemma : null, language, native, revision);
  const dictionaryLemma = pack.status === "done" && pack.result?.found ? pack.result.entries.find((entry) => entry.matchedForm)?.word : undefined;
  const target = useMemo(() => withDictionaryLemma(engineTarget, dictionaryLemma), [dictionaryLemma, engineTarget]);

  const known = language !== "und";
  const lookup = useTranslationLookup(service, isWord ? target.lemma : target.form, language, native, isWord ? "word" : "sentence", known, revision, isWord ? target.form : null);
  const sentenceLookup = useTranslationLookup(service, selection.sentence, language, native, "sentence", known && showSentence && isWord, revision);
  const vocabulary = useLiveVocabulary(isWord ? target : null, selection.sentence);
  const [googleText, setGoogleText] = useState<string | null>(null);
  const translationText = lookup.status === "ok" ? lookup.result.text : googleText;
  const showDictionaryTranslation = lookup.status === "ok" || lookup.status === "loading" || !settings.googleTranslate;

  const placement = useAnchoredPlacement(ref, rect);

  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node) && !isInFloatingLayer(event.target)) onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      const index = ["1", "2", "3", "4"].indexOf(event.key);
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (index >= 0 && vocabulary.canSave && tag !== "SELECT" && tag !== "INPUT") void vocabulary.setKnowledge(STATE_ORDER[index]!, translationText);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose, translationText, vocabulary]);

  const offer = useMemo(() => ({
    source: language,
    target: native,
    onInstalled: () => {
      refreshDictionaryPacks();
      service.refresh();
      setRevision((value) => value + 1);
    },
  }), [language, native, service]);

  return createPortal(
    <DictionaryOfferContext.Provider value={offer}>
      <div
        ref={ref}
        role="dialog"
        aria-label={t("tabs:web.live.lookup.title")}
        className="fixed z-[70] flex w-[22rem] flex-col rounded-lg border border-border-strong bg-surface text-foreground shadow-2xl"
        style={placement}
      >
        <header className="flex items-start gap-2 border-b border-border px-3 pb-2 pt-2.5">
          <div className="min-w-0 flex-1">
            <p className="truncate font-serif text-base font-semibold" lang={language}>{isWord ? target.lemma : target.form}</p>
            {isWord && target.lemma.toLowerCase() !== target.form.toLowerCase() && (
              <p className="truncate text-xs text-foreground-muted" lang={language}>{target.form}</p>
            )}
            {!isWord && <p className="text-[11px] uppercase tracking-wide text-foreground-subtle">{t("tabs:web.live.lookup.phrase")}</p>}
          </div>
          <div className="flex items-center gap-1 text-[11px] text-foreground-subtle" title={t("tabs:web.live.lookup.language")}>
            <Languages size={12} />
            <Select
              value={known ? language : ""}
              ariaLabel={t("tabs:web.live.lookup.language")}
              onChange={(code) => {
                const value = code || null;
                saveSiteLanguage(pageUrl, value);
                setSiteLanguage(value);
              }}
              items={[
                ...(!known ? [{ value: "", label: "?" }] : []),
                ...[...new Set([...(known ? [language] : []), ...LEARNING_LANGUAGES])].map((code) => ({ value: code, label: code.toUpperCase() })),
              ]}
              className="!h-6 !min-w-0 !gap-1 !px-1.5 text-[11px]"
            />
          </div>
          <button
            type="button"
            onClick={onClose}
            title={t("tabs:web.live.lookup.close")}
            aria-label={t("tabs:web.live.lookup.close")}
            className="grid h-6 w-6 flex-shrink-0 place-items-center rounded-sm text-foreground-subtle hover:bg-surface-muted hover:text-foreground"
          >
            <X size={14} />
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-2.5">
          {vocabulary.canSave && (
            <div className="grid grid-cols-2 gap-0.5" role="radiogroup" aria-label={target.lemma}>
              {STATE_ORDER.map((candidate, index) => (
                <button
                  key={candidate}
                  type="button"
                  role="radio"
                  aria-checked={vocabulary.state === candidate}
                  disabled={vocabulary.state === null || vocabulary.saving}
                  title={`${t(stateLabelKey(candidate))} (${index + 1})`}
                  onClick={() => void vocabulary.setKnowledge(candidate, translationText)}
                  className={`flex items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs disabled:opacity-60 ${vocabulary.state === candidate ? "bg-surface-muted text-foreground" : "text-foreground-muted hover:bg-surface-muted hover:text-foreground"}`}
                >
                  <span className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${STATE_DOT[candidate]}`} />
                  <span className="truncate">{t(stateLabelKey(candidate))}</span>
                  <span className="ml-auto text-[11px] text-foreground-subtle">{index + 1}</span>
                </button>
              ))}
            </div>
          )}

          {showDictionaryTranslation && (
            <section>
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-foreground-subtle">{t("tabs:web.live.lookup.translation")}</p>
              <Translation state={lookup} />
            </section>
          )}

          {settings.googleTranslate && (
            <section>
              <GoogleTranslatePanel
                text={target.form}
                sourceLanguage={known ? language : "auto"}
                targetLanguage={native}
                compact
                onTranslation={setGoogleText}
              />
            </section>
          )}

          {isWord && known && (
            <section>
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-foreground-subtle">{t("tabs:web.live.lookup.dictionary")}</p>
              <DictionaryEntryPanel form={target.form} lemma={target.lemma} lang={language} target={native} revision={revision} compact />
            </section>
          )}

          {isWord && selection.sentence && selection.sentence !== selection.text && (
            <section>
              <button
                type="button"
                onClick={() => setShowSentence((value) => !value)}
                className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-foreground-subtle hover:text-foreground"
              >
                {showSentence ? "▾" : "▸"} {t("tabs:web.live.lookup.sentence")}
              </button>
              <p className="font-serif text-xs italic leading-relaxed text-foreground-muted" lang={language}>{selection.sentence}</p>
              {showSentence && <div className="mt-1"><Translation state={sentenceLookup} /></div>}
            </section>
          )}
        </div>
      </div>
    </DictionaryOfferContext.Provider>,
    document.body,
  );
}
