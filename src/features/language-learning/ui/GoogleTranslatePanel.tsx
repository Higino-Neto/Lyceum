import { useEffect, useMemo, useState } from "react";
import toast from "react-hot-toast";
import { ArrowLeftRight, Copy, ExternalLink, Loader2, RotateCw } from "lucide-react";
import Select from "../../../components/ui/Select";
import { useTranslation } from "../../../i18n";
import { GOOGLE_LANGUAGES, googleTranslateWebUrl } from "../googleTranslate";
import { openInAppBrowser } from "../../reader-tabs/web/openInApp";
import { useGoogleTranslation } from "../useGoogleTranslation";

const TARGET_KEY = "lyceum:google-translate:target";

function baseCode(code: string | null | undefined): string {
  const value = (code ?? "").toLowerCase().split(/[-_]/)[0] ?? "";
  return value === "und" || value === "" ? "auto" : value;
}

function loadGoogleTarget(fallback: string): string {
  try {
    return localStorage.getItem(TARGET_KEY) || fallback;
  } catch {
    return fallback;
  }
}

function saveGoogleTarget(code: string) {
  try {
    localStorage.setItem(TARGET_KEY, code);
  } catch {
    // Preference only.
  }
}

function useLanguageName() {
  const { i18n } = useTranslation();
  return useMemo(() => {
    let names: Intl.DisplayNames | null = null;
    try {
      names = new Intl.DisplayNames([i18n.language], { type: "language" });
    } catch {
      names = null;
    }
    return (code: string) => {
      const name = names?.of(code) ?? code.toUpperCase();
      return name.charAt(0).toUpperCase() + name.slice(1);
    };
  }, [i18n.language]);
}

function openExternal(url: string) {
  openInAppBrowser(url, "Google Translate");
}

export interface GoogleTranslatePanelProps {
  text: string;
  /** Language of `text`; "und"/"auto" lets Google detect it. */
  sourceLanguage: string | null | undefined;
  /** The reader's language (default target). */
  targetLanguage: string;
  /** Lets the reader edit the text, like the Google Translate site. */
  editable?: boolean;
  /** Smaller type for the lookup cards. */
  compact?: boolean;
  /** Reports the current translation (e.g. to save it with a word). */
  onTranslation?: (text: string | null) => void;
  /** Hides the title row (the host already shows one). */
  hideTitle?: boolean;
}

/**
 * Google Translate inside Lyceum: source and target pickers with a swap
 * button, the translation, alternative translations and definitions for
 * single words, copy and a link to the full site. Shown wherever the reader
 * looks something up, next to the offline dictionaries.
 */
export function GoogleTranslatePanel({ text, sourceLanguage, targetLanguage, editable = false, compact = false, onTranslation, hideTitle = false }: GoogleTranslatePanelProps) {
  const { t, i18n } = useTranslation();
  const languageName = useLanguageName();
  const [source, setSource] = useState(() => baseCode(sourceLanguage));
  const [target, setTarget] = useState(() => baseCode(loadGoogleTarget(targetLanguage)) === "auto" ? baseCode(targetLanguage) : baseCode(loadGoogleTarget(targetLanguage)));
  const [draft, setDraft] = useState(text);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => setDraft(text), [text]);
  useEffect(() => setSource(baseCode(sourceLanguage)), [sourceLanguage]);

  const state = useGoogleTranslation(draft, source, target, true, i18n.language, attempt);
  const detected = state.status === "ok" && source === "auto" ? state.result.source : null;
  const translation = state.status === "ok" ? state.result.text : null;

  useEffect(() => {
    onTranslation?.(translation);
  }, [onTranslation, translation]);

  const languageItems = useMemo(() => {
    const codes = new Set<string>(GOOGLE_LANGUAGES);
    for (const code of [source, target, baseCode(targetLanguage)]) if (code !== "auto") codes.add(code);
    return [...codes]
      .map((code) => ({ value: code, label: languageName(code) }))
      .sort((a, b) => a.label.localeCompare(b.label, i18n.language));
  }, [i18n.language, languageName, source, target, targetLanguage]);

  const sourceItems = useMemo(() => [
    { value: "auto", label: detected ? t("learning:google.detected", { language: languageName(detected) }) : t("learning:google.detect") },
    ...languageItems,
  ], [detected, languageItems, languageName, t]);

  const swap = () => {
    const from = source === "auto" ? (detected ?? "auto") : source;
    if (from === "auto") return;
    setSource(target);
    setTarget(from);
    saveGoogleTarget(from);
    if (translation) setDraft(translation);
  };

  const textSize = compact ? "text-sm" : "text-base";
  const effectiveSource = source === "auto" ? detected ?? undefined : source;

  return (
    <div className="space-y-2">
      {!hideTitle && (
        <p className="text-[11px] font-semibold uppercase tracking-wide text-foreground-subtle">{t("learning:google.title")}</p>
      )}
      <div className="flex items-center gap-1">
        <Select
          value={source}
          items={sourceItems}
          onChange={setSource}
          ariaLabel={t("learning:google.source")}
          className="!h-7 !min-w-0 flex-1 !px-2 text-[11px]"
        />
        <button
          type="button"
          onClick={swap}
          disabled={source === "auto" && !detected}
          title={t("learning:google.swap")}
          aria-label={t("learning:google.swap")}
          className="grid h-7 w-7 flex-shrink-0 place-items-center rounded-md text-foreground-muted transition-colors hover:bg-surface-muted hover:text-foreground disabled:opacity-40"
        >
          <ArrowLeftRight size={13} />
        </button>
        <Select
          value={target}
          items={languageItems}
          onChange={(value) => {
            setTarget(value);
            saveGoogleTarget(value);
          }}
          ariaLabel={t("learning:google.target")}
          className="!h-7 !min-w-0 flex-1 !px-2 text-[11px]"
        />
      </div>

      {editable && (
        <textarea
          value={draft}
          autoFocus={!text}
          onChange={(event) => setDraft(event.target.value)}
          rows={Math.min(6, Math.max(2, Math.ceil(draft.length / 42)))}
          lang={effectiveSource}
          className={`w-full resize-none rounded-md border border-border bg-surface-muted/40 px-2.5 py-2 ${textSize} text-foreground outline-none focus:border-border-strong`}
        />
      )}

      <div className={`rounded-md bg-surface-muted/50 px-2.5 py-2 ${state.status === "idle" ? "hidden" : ""}`}>
        {state.status === "loading" && (
          <p className="flex items-center gap-2 text-xs text-foreground-subtle"><Loader2 size={12} className="animate-spin" />{t("learning:google.loading")}</p>
        )}
        {state.status === "error" && (
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-foreground-subtle">{state.offline ? t("learning:google.offline") : t("learning:google.failed")}</p>
            <button type="button" onClick={() => setAttempt((value) => value + 1)} className="flex flex-shrink-0 items-center gap-1 rounded-sm px-1.5 py-0.5 text-xs text-foreground-muted hover:bg-surface-muted hover:text-foreground">
              <RotateCw size={11} />{t("learning:google.retry")}
            </button>
          </div>
        )}
        {state.status === "ok" && (
          <div className="space-y-2">
            <p className={`${textSize} select-text leading-relaxed text-foreground`} lang={target}>{state.result.text}</p>
            {state.result.transliteration && <p className="text-xs italic text-foreground-subtle">{state.result.transliteration}</p>}
            {state.result.dictionary.length > 0 && (
              <div className="space-y-1">
                {state.result.dictionary.slice(0, 4).map((group) => (
                  <p key={group.pos} className="text-xs leading-snug text-foreground-muted">
                    <span className="mr-1.5 italic text-foreground-subtle">{group.pos}</span>
                    {group.terms.join(", ")}
                  </p>
                ))}
              </div>
            )}
            {state.result.definitions.length > 0 && (
              <details className="text-xs text-foreground-muted">
                <summary className="cursor-pointer select-none text-[11px] text-foreground-subtle hover:text-foreground">{t("learning:google.definitions")}</summary>
                <div className="mt-1 space-y-1" lang={state.result.source}>
                  {state.result.definitions.slice(0, 3).map((group) => (
                    <div key={group.pos}>
                      <p className="italic text-foreground-subtle">{group.pos}</p>
                      <ol className="ml-4 list-decimal space-y-0.5">
                        {group.glosses.map((gloss) => <li key={gloss}>{gloss}</li>)}
                      </ol>
                    </div>
                  ))}
                </div>
              </details>
            )}
            <div className="flex items-center justify-end gap-0.5">
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(state.result.text).then(() => toast.success(t("learning:google.copied"))).catch(() => undefined);
                }}
                title={t("learning:google.copy")}
                aria-label={t("learning:google.copy")}
                className="grid h-6 w-6 place-items-center rounded-sm text-foreground-subtle hover:bg-surface-muted hover:text-foreground"
              >
                <Copy size={12} />
              </button>
              <button
                type="button"
                onClick={() => openExternal(googleTranslateWebUrl(draft, source, target))}
                title={t("learning:google.open")}
                aria-label={t("learning:google.open")}
                className="grid h-6 w-6 place-items-center rounded-sm text-foreground-subtle hover:bg-surface-muted hover:text-foreground"
              >
                <ExternalLink size={12} />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
